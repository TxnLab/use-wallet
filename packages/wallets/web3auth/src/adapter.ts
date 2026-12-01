/**
 * Web3Auth Wallet Adapter for Algorand
 *
 * SECURITY CONSIDERATIONS:
 * - Web3Auth exposes the raw private key for non-EVM chains like Algorand
 * - This implementation uses SecureKeyContainer to minimize key exposure
 * - Keys are never persisted to localStorage or any storage
 * - Keys are cleared from memory immediately after signing operations
 * - Session resumption requires re-authentication (keys are not cached)
 *
 * @see https://web3auth.io/docs
 */

import algosdk from 'algosdk'
import {
  BaseWallet,
  SecureKeyContainer,
  zeroMemory,
  deriveAlgorandAccountFromEd25519,
  flattenTxnGroup,
  isSignedTxn,
  isTransactionArray,
  type AdapterConstructorParams,
  type WalletAccount,
  type WalletMetadata,
  type WalletState
} from '@txnlab/use-wallet/adapter'

const LOCAL_STORAGE_WEB3AUTH_KEY = '@txnlab/use-wallet:v5:web3auth'

/**
 * Web3Auth network IDs, the same strings as Web3Auth's `WEB3AUTH_NETWORK`.
 * Literals so the SFA path doesn't load `@web3auth/modal` just for the constant.
 */
const WEB3AUTH_NETWORKS: Record<string, string> = {
  mainnet: 'mainnet',
  testnet: 'testnet',
  sapphire_mainnet: 'sapphire_mainnet',
  sapphire_devnet: 'sapphire_devnet',
  cyan: 'cyan',
  aqua: 'aqua'
}

/** Metadata persisted to localStorage for Web3Auth session restoration */
interface Web3AuthMetadata {
  /** Whether the session was established using Single Factor Auth (SFA) vs modal */
  usingSFA: boolean
}

// Type definitions for Web3Auth (to avoid requiring the package at compile time)
// These are minimal type definitions that match the actual Web3Auth API
interface IWeb3AuthProvider {
  request<T>(args: { method: string; params?: unknown }): Promise<T>
}

interface IWeb3AuthUserInfo {
  email?: string
  name?: string
  profileImage?: string
  verifier?: string
  verifierId?: string
  typeOfLogin?: string
  aggregateVerifier?: string
}

/**
 * Modal SDK v11 connection. The provider that serves `private_key` is
 * `ethereumProvider`, whatever the chain. v11 removed the `provider` getter
 * that v10 had on the Web3Auth instance.
 */
interface IWeb3AuthConnection {
  ethereumProvider: IWeb3AuthProvider | null
}

interface IWeb3AuthModal {
  init(): Promise<void>
  connect(): Promise<IWeb3AuthConnection | null>
  logout(): Promise<void>
  connected: boolean
  /** Throws while a connected connector isn't ready yet */
  readonly connection: IWeb3AuthConnection | null
  getUserInfo(): Promise<Partial<IWeb3AuthUserInfo>>
}

// Single Factor Auth SDK interface (for custom JWT auth)
interface IWeb3AuthSFA {
  init(): Promise<void>
  connect(params: {
    verifier: string
    verifierId: string
    idToken: string
  }): Promise<IWeb3AuthProvider | null>
  logout(): Promise<void>
  connected: boolean
  provider: IWeb3AuthProvider | null
}

/**
 * Parameters for custom authentication (e.g., Firebase, custom JWT)
 */
export interface Web3AuthCustomAuth {
  /**
   * Custom verifier name configured in Web3Auth dashboard
   */
  verifier: string

  /**
   * User identifier (e.g., email, Firebase UID)
   */
  verifierId: string

  /**
   * JWT token from your authentication provider (e.g., Firebase ID token)
   */
  idToken: string
}

/**
 * Credentials returned by getAuthCredentials callback
 */
export interface Web3AuthCredentials {
  /**
   * JWT token from your authentication provider (e.g., Firebase ID token)
   */
  idToken: string

  /**
   * User identifier (e.g., email, Firebase UID)
   */
  verifierId: string

  /**
   * Custom verifier name (optional, uses options.verifier if not provided)
   */
  verifier?: string
}

/**
 * Web3Auth configuration options
 */
export interface Web3AuthOptions {
  /**
   * Web3Auth Client ID from the dashboard
   * @see https://dashboard.web3auth.io
   */
  clientId: string

  /**
   * Web3Auth network (mainnet, testnet, sapphire_mainnet, sapphire_devnet, cyan, aqua)
   * @default 'sapphire_mainnet'
   */
  web3AuthNetwork?: 'mainnet' | 'testnet' | 'sapphire_mainnet' | 'sapphire_devnet' | 'cyan' | 'aqua'

  /**
   * Login provider to use (google, facebook, twitter, discord, etc.)
   * If not specified, the Web3Auth modal will be shown
   */
  loginProvider?:
    | 'google'
    | 'facebook'
    | 'twitter'
    | 'discord'
    | 'reddit'
    | 'twitch'
    | 'apple'
    | 'line'
    | 'github'
    | 'kakao'
    | 'linkedin'
    | 'weibo'
    | 'wechat'
    | 'email_passwordless'
    | 'sms_passwordless'

  /**
   * Login hint for email_passwordless or sms_passwordless
   */
  loginHint?: string

  /**
   * UI configuration for the Web3Auth modal
   */
  uiConfig?: {
    appName?: string
    appUrl?: string
    logoLight?: string
    logoDark?: string
    defaultLanguage?: string
    mode?: 'light' | 'dark' | 'auto'
    theme?: Record<string, string>
  }

  /**
   * Whether to use the popup flow instead of redirect
   * @default true
   */
  usePopup?: boolean

  /**
   * Default verifier name for custom authentication.
   * When set, connect() can be called with just { idToken, verifierId }
   */
  verifier?: string

  /**
   * Callback to get fresh authentication credentials when session expires.
   * Required for automatic re-authentication with Single Factor Auth (SFA).
   *
   * If not provided and the session expires, signTransactions() will throw
   * an error requiring the user to call connect() with fresh credentials.
   *
   * @example
   * ```typescript
   * getAuthCredentials: async () => {
   *   const user = firebase.auth().currentUser
   *   if (!user) throw new Error('Not logged in')
   *   const idToken = await user.getIdToken(true)
   *   return { idToken, verifierId: user.email || user.uid }
   * }
   * ```
   */
  getAuthCredentials?: () => Promise<Web3AuthCredentials>
}

import { icon } from './icon'

const ICON = `data:image/svg+xml;base64,${btoa(icon)}`

export class Web3AuthAdapter extends BaseWallet<Web3AuthOptions> {
  private web3auth: IWeb3AuthModal | null = null
  private web3authSFA: IWeb3AuthSFA | null = null
  private userInfo: Partial<IWeb3AuthUserInfo> | null = null

  /**
   * SECURITY: We store only the address, NEVER the private key.
   * Keys are fetched fresh from Web3Auth and immediately cleared after use.
   */
  private _address: string | null = null

  /** Track which SDK is currently in use */
  private usingSFA: boolean = false

  constructor(params: AdapterConstructorParams<Web3AuthOptions>) {
    super(params)

    if (!params.options?.clientId) {
      this.logger.error('Missing required option: clientId')
      throw new Error('Missing required option: clientId')
    }

    // Apply defaults
    this.options = {
      web3AuthNetwork: 'sapphire_mainnet',
      usePopup: true,
      ...params.options
    }
  }

  static defaultMetadata: WalletMetadata = {
    name: 'Web3Auth',
    icon: ICON
  }

  // ---------- Metadata Persistence ----------------------------------- //

  private loadMetadata(): Web3AuthMetadata | null {
    if (typeof localStorage === 'undefined') return null
    const data = localStorage.getItem(LOCAL_STORAGE_WEB3AUTH_KEY)
    if (!data) return null
    try {
      return JSON.parse(data) as Web3AuthMetadata
    } catch {
      return null
    }
  }

  private saveMetadata(): void {
    if (typeof localStorage === 'undefined') return
    const metadata: Web3AuthMetadata = { usingSFA: this.usingSFA }
    localStorage.setItem(LOCAL_STORAGE_WEB3AUTH_KEY, JSON.stringify(metadata))
  }

  private clearMetadata(): void {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(LOCAL_STORAGE_WEB3AUTH_KEY)
  }

  // ---------- Client Initialization ---------------------------------- //

  /**
   * Initialize the Web3Auth client (v11 Modal SDK)
   */
  private async initializeClient(): Promise<IWeb3AuthModal> {
    this.logger.info('Initializing Web3Auth client...')

    let Web3Auth: any

    try {
      // Dynamic import - @web3auth/modal is a dependency
      const modal = await import('@web3auth/modal')
      Web3Auth = modal.Web3Auth
    } catch (error) {
      this.logger.error('Failed to load Web3Auth.', error)
      throw new Error('Web3Auth package not found. Please install @web3auth/modal')
    }

    // v10+: Chain config and provider are handled internally for non-EVM chains.
    // Only clientId, web3AuthNetwork, and uiConfig are needed.
    const web3auth = new Web3Auth({
      clientId: this.options.clientId,
      web3AuthNetwork: WEB3AUTH_NETWORKS[this.options.web3AuthNetwork || 'sapphire_mainnet'] as any,
      uiConfig: this.options.uiConfig
    })

    await web3auth.init()
    this.web3auth = web3auth
    this.logger.info('Web3Auth client initialized')

    return web3auth
  }

  /**
   * Initialize the Web3Auth Single Factor Auth client for custom JWT authentication.
   * SFA SDK is still at v9 and requires CommonPrivateKeyProvider with chain config.
   */
  private async initializeSFAClient(): Promise<IWeb3AuthSFA> {
    this.logger.info('Initializing Web3Auth Single Factor Auth client...')

    let Web3Auth: any

    let CommonPrivateKeyProvider: any

    try {
      // Dynamic imports
      const sfa = await import('@web3auth/single-factor-auth')
      Web3Auth = sfa.Web3Auth
      const baseProvider = await import('@web3auth/base-provider')
      CommonPrivateKeyProvider = baseProvider.CommonPrivateKeyProvider
    } catch {
      this.logger.error(
        'Failed to load Web3Auth SFA. Make sure @web3auth/single-factor-auth ' +
          'and @web3auth/base-provider are installed.'
      )
      throw new Error(
        'Web3Auth SFA packages not found. Please install @web3auth/single-factor-auth ' +
          'and @web3auth/base-provider'
      )
    }

    const chainConfig = {
      chainNamespace: 'other',
      chainId: 'algorand',
      rpcTarget: 'https://mainnet-api.algonode.cloud',
      displayName: 'Algorand',
      blockExplorerUrl: 'https://lora.algokit.io/mainnet',
      ticker: 'ALGO',
      tickerName: 'Algorand'
    }

    // SFA v9 still requires CommonPrivateKeyProvider for non-EVM chains
    const privateKeyProvider = new CommonPrivateKeyProvider({
      config: { chainConfig }
    })

    const web3authSFA = new Web3Auth({
      clientId: this.options.clientId,
      web3AuthNetwork: WEB3AUTH_NETWORKS[this.options.web3AuthNetwork || 'sapphire_mainnet'] as any,
      privateKeyProvider
    })

    await web3authSFA.init()
    this.web3authSFA = web3authSFA
    this.logger.info('Web3Auth SFA client initialized')

    return web3authSFA
  }

  // ---------- Secure Key Handling ------------------------------------ //

  /**
   * SECURITY: Fetch the private key from Web3Auth and return it in a SecureKeyContainer.
   * The caller MUST call container.clear() when done.
   *
   * @returns SecureKeyContainer holding the private key
   */
  private async getSecureKey(): Promise<SecureKeyContainer> {
    // Get the provider from either the modal SDK or SFA SDK
    const provider = this.usingSFA ? this.web3authSFA?.provider : this.getModalProvider()

    if (!provider) {
      throw new Error('Web3Auth not connected')
    }

    this.logger.debug('Fetching private key from Web3Auth...')

    // Request the private key from Web3Auth
    // For non-EVM chains, Web3Auth returns the raw ed25519 private key
    const privateKeyHex = await provider.request<string>({
      method: 'private_key'
    })

    if (!privateKeyHex || typeof privateKeyHex !== 'string') {
      throw new Error('Failed to retrieve private key from Web3Auth')
    }

    // Convert hex string to Uint8Array
    const privateKeyBytes = this.hexToBytes(privateKeyHex)

    // SECURITY: Immediately clear the hex string from our scope
    // (The original string may still exist in Web3Auth's scope)

    // Wrap in SecureKeyContainer for safe handling
    const container = new SecureKeyContainer(privateKeyBytes)

    // SECURITY: Zero the local copy now that it's in the container
    zeroMemory(privateKeyBytes)

    this.logger.debug('Private key retrieved and secured')
    return container
  }

  /**
   * The modal SDK's provider for the active connection, or null when there
   * isn't one.
   */
  private getModalProvider(): IWeb3AuthProvider | null {
    try {
      return this.web3auth?.connection?.ethereumProvider ?? null
    } catch {
      // The `connection` getter throws while the connector isn't ready
      return null
    }
  }

  /**
   * Convert a hex string to Uint8Array
   */
  private hexToBytes(hex: string): Uint8Array {
    // Remove 0x prefix if present
    const cleanHex = hex.startsWith('0x') ? hex.slice(2) : hex
    const bytes = new Uint8Array(cleanHex.length / 2)
    for (let i = 0; i < cleanHex.length; i += 2) {
      bytes[i / 2] = parseInt(cleanHex.slice(i, i + 2), 16)
    }
    return bytes
  }

  // ---------- Session Management ------------------------------------- //

  /**
   * Check if Web3Auth is currently connected with a valid session
   */
  private isWeb3AuthConnected(): boolean {
    if (this.usingSFA) {
      return Boolean(this.web3authSFA?.connected && this.web3authSFA?.provider)
    }
    return Boolean(this.web3auth?.connected && this.getModalProvider())
  }

  /**
   * Ensure Web3Auth is connected and ready for signing.
   * Re-authenticates if the session has expired.
   *
   * This is called lazily when signTransactions() is invoked.
   */
  private async ensureConnected(): Promise<void> {
    if (this.isWeb3AuthConnected()) {
      this.logger.debug('Web3Auth session still valid')
      return
    }

    this.logger.info('Web3Auth session expired or not initialized, re-authenticating...')

    if (this.usingSFA) {
      await this.reconnectSFA()
    } else {
      await this.reconnectModal()
    }
  }

  /**
   * Re-authenticate using Single Factor Auth (Firebase, custom JWT)
   *
   * Requires getAuthCredentials callback to be configured in options.
   * If the callback returns credentials for a different user, this will
   * disconnect the current wallet (the user logged out and back in as someone else).
   */
  private async reconnectSFA(): Promise<void> {
    if (!this.options.getAuthCredentials) {
      this.logger.error('Cannot re-authenticate: getAuthCredentials callback not configured')
      throw new Error(
        'Web3Auth session expired. Configure getAuthCredentials option for automatic re-auth, ' +
          'or call disconnect() and connect() with fresh credentials.'
      )
    }

    this.logger.info('Getting fresh credentials for SFA re-authentication...')

    let credentials: Web3AuthCredentials
    try {
      credentials = await this.options.getAuthCredentials()
    } catch (error: any) {
      // User is no longer authenticated with the identity provider (e.g., logged out of Firebase)
      this.logger.warn('Failed to get auth credentials, user may have logged out:', error.message)
      this.onDisconnect()
      throw new Error('Authentication provider session expired. Please log in again.')
    }

    // Initialize SFA client if needed
    const web3authSFA = this.web3authSFA || (await this.initializeSFAClient())

    // Logout first if still connected (stale session)
    if (web3authSFA.connected) {
      try {
        await web3authSFA.logout()
      } catch {
        // Ignore logout errors
      }
    }

    const verifier = credentials.verifier || this.options.verifier
    if (!verifier) {
      throw new Error('No verifier configured for SFA authentication')
    }

    // Connect with fresh credentials
    const provider = await web3authSFA.connect({
      verifier,
      verifierId: credentials.verifierId,
      idToken: credentials.idToken
    })

    if (!provider) {
      throw new Error('Failed to re-authenticate with Web3Auth SFA')
    }

    this.usingSFA = true
    this.saveMetadata()

    // Verify we got the same address (same user)
    await this.verifyAddressMatch()
  }

  /**
   * Re-authenticate using the Web3Auth modal
   *
   * Shows the Web3Auth login modal for the user to authenticate again.
   * If they log in as a different user, this will disconnect the current wallet.
   */
  private async reconnectModal(): Promise<void> {
    this.logger.info('Showing Web3Auth modal for re-authentication...')

    const web3auth = this.web3auth || (await this.initializeClient())

    // Logout first if still connected (stale session)
    if (web3auth.connected) {
      try {
        await web3auth.logout()
      } catch {
        // Ignore logout errors
      }
    }

    const connection = await web3auth.connect()

    if (!connection?.ethereumProvider) {
      throw new Error('Re-authentication cancelled or failed')
    }

    this.usingSFA = false
    this.saveMetadata()

    // Get updated user info
    this.userInfo = await web3auth.getUserInfo()

    // Verify we got the same address (same user)
    await this.verifyAddressMatch()
  }

  /**
   * Verify that the current Web3Auth session matches the cached address.
   *
   * If the address doesn't match (user logged in as someone else),
   * this disconnects the wallet entirely -- it's a different identity.
   */
  private async verifyAddressMatch(): Promise<void> {
    const keyContainer = await this.getSecureKey()

    try {
      const currentAddress = await keyContainer.useKey(async (secretKey) => {
        const account = await deriveAlgorandAccountFromEd25519(secretKey)
        const addr = account.addr
        zeroMemory(account.sk)
        return addr
      })

      if (currentAddress !== this._address) {
        this.logger.warn('Re-authenticated as different user, disconnecting wallet', {
          expected: this._address,
          actual: currentAddress
        })

        // Different user = different wallet. Full disconnect required.
        this.onDisconnect()

        throw new Error(
          `Re-authenticated as a different account. Expected ${this._address}, ` +
            `got ${currentAddress}. Please connect again with the correct account.`
        )
      }

      this.logger.info('Address verified, session restored')
    } finally {
      keyContainer.clear()
    }
  }

  // ---------- Public Methods ----------------------------------------- //

  /**
   * Connect to Web3Auth
   *
   * @param args - Optional connection arguments
   * @param args.idToken - JWT token for custom authentication (e.g., Firebase ID token)
   * @param args.verifierId - User identifier for custom authentication (e.g., email, uid)
   * @param args.verifier - Custom verifier name (uses options.verifier if not provided)
   *
   * @example
   * // Standard modal connection
   * await wallet.connect()
   *
   * @example
   * // Custom authentication with Firebase
   * await wallet.connect({
   *   idToken: firebaseIdToken,
   *   verifierId: user.email,
   *   verifier: 'my-firebase-verifier'
   * })
   */
  public connect = async (args?: Record<string, any>): Promise<WalletAccount[]> => {
    this.logger.info('Connecting to Web3Auth...')

    try {
      let provider: IWeb3AuthProvider | null

      // Check if custom authentication params are provided
      const idToken = args?.idToken as string | undefined
      const verifierId = args?.verifierId as string | undefined
      const verifier = (args?.verifier as string | undefined) || this.options.verifier

      if (idToken && verifierId) {
        // Custom authentication flow using Single Factor Auth (e.g., Firebase)
        if (!verifier) {
          throw new Error(
            'Custom authentication requires a verifier. Provide it in connect() args or options.verifier'
          )
        }

        this.logger.info('Connecting with custom authentication (SFA)...', {
          verifier,
          verifierId
        })

        // Initialize the SFA client
        const web3authSFA = this.web3authSFA || (await this.initializeSFAClient())

        // If already connected, logout first to allow reconnection with potentially different credentials
        if (web3authSFA.connected) {
          this.logger.debug('SFA already connected, logging out first...')
          try {
            await web3authSFA.logout()
          } catch {
            // Ignore logout errors
          }
        }

        // Connect using Single Factor Auth - no modal, direct connection
        provider = await web3authSFA.connect({
          verifier,
          verifierId,
          idToken
        })

        this.usingSFA = true

        // SFA doesn't provide getUserInfo, use verifierId as display name
        this.userInfo = { email: verifierId }
      } else {
        // Standard modal connection
        const web3auth = this.web3auth || (await this.initializeClient())
        const connection = await web3auth.connect()
        provider = connection?.ethereumProvider ?? null

        this.usingSFA = false

        // Get user info for display purposes (modal SDK only)
        this.userInfo = await web3auth.getUserInfo()
        this.logger.debug('User info retrieved', {
          email: this.userInfo.email
        })
      }

      if (!provider) {
        throw new Error('Failed to connect to Web3Auth')
      }

      // SECURITY: Get the key, derive the address, and immediately clear the key
      const keyContainer = await this.getSecureKey()

      try {
        const address = await keyContainer.useKey(async (secretKey) => {
          const account = await deriveAlgorandAccountFromEd25519(secretKey)
          // SECURITY: Zero the derived account's secret key immediately
          const addr = account.addr
          zeroMemory(account.sk)
          return addr
        })

        this._address = address
      } finally {
        // SECURITY: Always clear the key container
        keyContainer.clear()
      }

      const walletAccount: WalletAccount = {
        name: this.userInfo.name || this.userInfo.email || `${this.metadata.name} Account`,
        address: this._address
      }

      const walletState: WalletState = {
        accounts: [walletAccount],
        activeAccount: walletAccount
      }

      this.store.addWallet(walletState)

      // Save metadata only after successful connection
      this.saveMetadata()

      this.logger.info('Connected successfully', { address: this._address })
      return [walletAccount]
    } catch (error: any) {
      this.logger.error('Error connecting to Web3Auth:', error.message)
      throw error
    }
  }

  /**
   * Disconnect from Web3Auth
   */
  public disconnect = async (): Promise<void> => {
    this.logger.info('Disconnecting from Web3Auth...')

    try {
      if (this.usingSFA && this.web3authSFA?.connected) {
        await this.web3authSFA.logout()
      } else if (this.web3auth?.connected) {
        await this.web3auth.logout()
      }
    } catch (error: any) {
      this.logger.warn('Error during Web3Auth logout:', error.message)
    }

    // Clear local state
    this._address = null
    this.userInfo = null
    this.usingSFA = false
    this.clearMetadata()
    this.onDisconnect()

    this.logger.info('Disconnected')
  }

  /**
   * Resume session from cached state
   *
   * LAZY AUTHENTICATION: We do NOT connect to Web3Auth here.
   * We simply restore the cached address from localStorage.
   * Web3Auth connection is deferred until signTransactions() is called.
   */
  public resumeSession = async (): Promise<void> => {
    try {
      const walletState = this.store.getWalletState()

      if (!walletState) {
        this.logger.info('No session to resume')
        return
      }

      const storedAccount = walletState.accounts[0]

      if (!storedAccount?.address) {
        this.logger.warn('No address found in cached session')
        this.onDisconnect()
        return
      }

      // Just restore the cached address - don't initialize Web3Auth
      this._address = storedAccount.address
      this.userInfo = { name: storedAccount.name }

      // Restore usingSFA flag from metadata
      const metadata = this.loadMetadata()
      if (metadata) {
        this.usingSFA = metadata.usingSFA
      }

      this.logger.info('Session restored from cache (lazy mode)', {
        address: this._address
      })
    } catch (error: any) {
      this.logger.error('Error resuming session:', error.message)
      this.onDisconnect()
      throw error
    }
  }

  // ---------- Private Key Access ------------------------------------- //

  public canUsePrivateKey = true

  /**
   * Provide scoped access to the private key via a callback.
   *
   * The callback receives a 64-byte Algorand secret key (ed25519 seed + public key).
   * The key is a fresh copy that is guaranteed to be zeroed from memory when the
   * callback completes, whether it succeeds or throws.
   *
   * SECURITY: The key is fetched fresh from Web3Auth for each call and never cached.
   *
   * @example
   * ```typescript
   * const result = await wallet.withPrivateKey(async (secretKey) => {
   *   // secretKey is a 64-byte Uint8Array
   *   // Use for custom signing, authentication, etc.
   *   return doSomethingWith(secretKey)
   * })
   * // secretKey is zeroed at this point
   * ```
   */
  public withPrivateKey = async <T>(
    callback: (secretKey: Uint8Array) => Promise<T>
  ): Promise<T> => {
    this.logger.debug('withPrivateKey: Providing private key access...')

    // Ensure Web3Auth is connected (re-authenticates if session expired)
    await this.ensureConnected()

    // SECURITY: Fetch key, derive Algorand account, provide copy to consumer
    const keyContainer = await this.getSecureKey()

    try {
      return await keyContainer.useKey(async (secretKey) => {
        const account = await deriveAlgorandAccountFromEd25519(secretKey)

        // Create a copy for the consumer
        const skCopy = new Uint8Array(account.sk)

        // SECURITY: Zero the derived account's secret key immediately
        zeroMemory(account.sk)

        try {
          return await callback(skCopy)
        } finally {
          // SECURITY: Always zero the consumer's copy
          zeroMemory(skCopy)
        }
      })
    } finally {
      // SECURITY: Always clear the key container
      keyContainer.clear()
    }
  }

  // ---------- Transaction Signing ------------------------------------ //

  /**
   * Process transactions for signing
   */
  private processTxns(
    txnGroup: algosdk.Transaction[],
    indexesToSign?: number[]
  ): algosdk.Transaction[] {
    const txnsToSign: algosdk.Transaction[] = []

    txnGroup.forEach((txn, index) => {
      const isIndexMatch = !indexesToSign || indexesToSign.includes(index)
      const signer = txn.sender.toString()
      const canSignTxn = signer === this._address

      if (isIndexMatch && canSignTxn) {
        txnsToSign.push(txn)
      }
    })

    return txnsToSign
  }

  /**
   * Process encoded transactions for signing
   */
  private processEncodedTxns(
    txnGroup: Uint8Array[],
    indexesToSign?: number[]
  ): algosdk.Transaction[] {
    const txnsToSign: algosdk.Transaction[] = []

    txnGroup.forEach((txnBuffer, index) => {
      const decodedObj = algosdk.msgpackRawDecode(txnBuffer)
      const isSigned = isSignedTxn(decodedObj)

      const txn: algosdk.Transaction = isSigned
        ? algosdk.decodeSignedTransaction(txnBuffer).txn
        : algosdk.decodeUnsignedTransaction(txnBuffer)

      const isIndexMatch = !indexesToSign || indexesToSign.includes(index)
      const signer = txn.sender.toString()
      const canSignTxn = !isSigned && signer === this._address

      if (isIndexMatch && canSignTxn) {
        txnsToSign.push(txn)
      }
    })

    return txnsToSign
  }

  /**
   * Sign transactions
   *
   * LAZY AUTHENTICATION: If the Web3Auth session has expired, this will
   * automatically re-authenticate before signing.
   *
   * SECURITY: The private key is fetched fresh, used for signing,
   * and immediately cleared from memory. The key is never stored
   * between signing operations.
   */
  public signTransactions = async <T extends algosdk.Transaction[] | Uint8Array[]>(
    txnGroup: T | T[],
    indexesToSign?: number[]
  ): Promise<(Uint8Array | null)[]> => {
    try {
      this.logger.debug('Signing transactions...', {
        txnGroup,
        indexesToSign
      })

      // Ensure Web3Auth is connected (re-authenticates if session expired)
      await this.ensureConnected()

      let txnsToSign: algosdk.Transaction[] = []

      // Determine type and process transactions for signing
      if (isTransactionArray(txnGroup)) {
        const flatTxns: algosdk.Transaction[] = flattenTxnGroup(txnGroup)
        txnsToSign = this.processTxns(flatTxns, indexesToSign)
      } else {
        const flatTxns: Uint8Array[] = flattenTxnGroup(txnGroup as Uint8Array[])
        txnsToSign = this.processEncodedTxns(flatTxns, indexesToSign)
      }

      if (txnsToSign.length === 0) {
        this.logger.debug('No transactions to sign')
        return []
      }

      // SECURITY: Fetch key, sign, and immediately clear
      const keyContainer = await this.getSecureKey()
      let signedTxns: Uint8Array[] = []

      try {
        signedTxns = await keyContainer.useKey(async (secretKey) => {
          const account = await deriveAlgorandAccountFromEd25519(secretKey)

          try {
            // Sign all transactions
            const signed = txnsToSign.map((txn) => txn.signTxn(account.sk))
            return signed
          } finally {
            // SECURITY: Always zero the account's secret key
            zeroMemory(account.sk)
          }
        })
      } finally {
        // SECURITY: Always clear the key container
        keyContainer.clear()
      }

      this.logger.debug('Transactions signed successfully', {
        count: signedTxns.length
      })
      return signedTxns
    } catch (error: any) {
      this.logger.error('Error signing transactions:', error.message)
      throw error
    }
  }
}
