---
layout:
  title:
    visible: true
  description:
    visible: false
  tableOfContents:
    visible: true
  outline:
    visible: true
  pagination:
    visible: true
---

# Signing Transactions

The `useWallet` hook/composable/primitive provides two methods for signing Algorand transactions:

* `signTransactions` - For directly signing transactions
* `transactionSigner` - For use with transaction composers that accept an `algosdk.TransactionSigner`

{% hint style="warning" %}
**Important:** Some wallet providers require transaction signature requests to be initiated by direct user interaction (such as a button click). For web wallets this is enforced by the browser as a security measure. It is generally good practice to ensure each signature request is triggered by a user action like clicking a button.
{% endhint %}

### signTransactions

The [`signTransactions`](../api-reference/usewallet.md) method accepts either:

* An array of `algosdk.Transaction` objects
* An array of encoded transactions (`Uint8Array`)
* An array of arrays of either of the above (for transaction groups)

It returns an array of `Uint8Array | null`, where `null` indicates an unsigned transaction.

{% tabs %}
{% tab title="React" %}
```tsx
import { useWallet } from '@txnlab/use-wallet-react'
import algosdk from 'algosdk'

function SendTransaction() {
  const {
    activeAddress,
    signTransactions,
    algodClient
  } = useWallet()

  const handleSend = async () => {
    if (!activeAddress) return

    try {
      // Create transaction
      const suggestedParams = await algodClient.getTransactionParams().do()
      const transaction = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
        sender: activeAddress,
        receiver: activeAddress,
        amount: 0,
        suggestedParams
      })

      // Sign transaction
      const signedTxns = await signTransactions([transaction])

      // Send transaction
      const { txid } = await algodClient.sendRawTransaction(signedTxns).do()
      
      // Wait for confirmation
      const result = await algosdk.waitForConfirmation(algodClient, txid, 4)
      console.log(`Transaction confirmed at round ${result['confirmed-round']}`)
    } catch (error) {
      console.error('Error:', error)
    }
  }

  return (
    <button onClick={handleSend}>Send Transaction</button>
  )
}
```
{% endtab %}

{% tab title="Vue" %}
```typescript
<script setup lang="ts">
  import { useWallet } from '@txnlab/use-wallet-vue'
  import algosdk from 'algosdk'

  const {
    activeAddress,
    signTransactions,
    algodClient
  } = useWallet()

  const handleSend = async () => {
    if (!activeAddress.value) return

    try {
      // Create transaction
      const suggestedParams = await algodClient.value.getTransactionParams().do()
      const transaction = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
        sender: activeAddress.value,
        receiver: activeAddress.value,
        amount: 0,
        suggestedParams
      })

      // Sign transaction
      const signedTxns = await signTransactions([transaction])

      // Send transaction
      const { txid } = await algodClient.value.sendRawTransaction(signedTxns).do()
      
      // Wait for confirmation
      const result = await algosdk.waitForConfirmation(algodClient.value, txid, 4)
      console.log(`Transaction confirmed at round ${result['confirmed-round']}`)
    } catch (error) {
      console.error('Error:', error)
    }
  }
</script>

<template>
  <button @click="handleSend">Send Transaction</button>
</template>
```
{% endtab %}

{% tab title="Solid" %}
```tsx
import { useWallet } from '@txnlab/use-wallet-solid'
import algosdk from 'algosdk'

function SendTransaction() {
  const {
    activeAddress,
    signTransactions,
    algodClient
  } = useWallet()

  const handleSend = async () => {
    if (!activeAddress()) return

    try {
      // Create transaction
      const suggestedParams = await algodClient().getTransactionParams().do()
      const transaction = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
        sender: activeAddress(),
        receiver: activeAddress(),
        amount: 0,
        suggestedParams
      })

      // Sign transaction
      const signedTxns = await signTransactions([transaction])

      // Send transaction
      const { txid } = await algodClient().sendRawTransaction(signedTxns).do()
      
      // Wait for confirmation
      const result = await algosdk.waitForConfirmation(algodClient(), txid, 4)
      console.log(`Transaction confirmed at round ${result['confirmed-round']}`)
    } catch (error) {
      console.error('Error:', error)
    }
  }

  return (
    <button onClick={handleSend}>Send Transaction</button>
  )
}
```
{% endtab %}

{% tab title="Svelte" %}
```typescript
<script lang="ts">
  import { useWallet } from '@txnlab/use-wallet-svelte'
  import algosdk from 'algosdk'

  const {
    activeAddress,
    signTransactions,
    algodClient
  } = useWallet()

  const handleSend = async () => {
    if (!activeAddress.current) return

    try {
      // Create transaction
      const suggestedParams = await algodClient.current.getTransactionParams().do()
      const transaction = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
        sender: activeAddress.current,
        receiver: activeAddress.current,
        amount: 0,
        suggestedParams
      })

      // Sign transaction
      const signedTxns = await signTransactions([transaction])

      // Send transaction
      const { txid } = await algodClient.current.sendRawTransaction(signedTxns).do()
      
      // Wait for confirmation
      const result = await algosdk.waitForConfirmation(algodClient.current, txid, 4)
      console.log(`Transaction confirmed at round ${result['confirmed-round']}`)
    } catch (error) {
      console.error('Error:', error)
    }
  }
</script>

<button onclick={handleSend}>Send Transaction</button>
```
{% endtab %}
{% endtabs %}

For more information about constructing and sending transactions with the Algorand JavaScript SDK, see the [JS SDK: Your First Transaction](https://developer.algorand.org/docs/sdks/javascript/) guide in the Algorand Developer Portal.

### transactionSigner

The [`transactionSigner`](../api-reference/usewallet.md) provides a typed `algosdk.TransactionSigner` that can be used with transaction composers. This is particularly useful when working with ABI method calls or when you need to compose multiple transactions.

#### With Atomic Transaction Composer

The `AtomicTransactionComposer` (ATC) is the recommended way to build and execute groups of transactions, especially when working with smart contracts.

Here's an example using ATC to combine an ABI method call with a payment transaction:

{% tabs %}
{% tab title="React" %}
```tsx
import { useWallet } from '@txnlab/use-wallet-react'
import algosdk from 'algosdk'

function CallContractAtc() {
  const {
    activeAddress,
    transactionSigner,
    algodClient
  } = useWallet()

  const handleCall = async () => {
    if (!activeAddress) return

    try {
      // Create ATC instance
      const atc = new algosdk.AtomicTransactionComposer()
      
      // Get suggested params
      const suggestedParams = await algodClient.getTransactionParams().do()
      
      // Add ABI method call
      const method = algosdk.ABIMethod.fromSignature('hello(string)string')
      atc.addMethodCall({
        sender: activeAddress,
        signer: transactionSigner,
        appID: 123,
        method,
        methodArgs: ['World'],
        suggestedParams,
      })

      // Add payment transaction
      const paymentTxn = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
        sender: activeAddress,
        receiver: activeAddress,
        amount: 1000,
        suggestedParams,
      })
      atc.addTransaction({ txn: paymentTxn, signer: transactionSigner })

      // Execute transaction group
      const result = await atc.execute(algodClient, 4)
      console.log('Transaction confirmed:', result.txIDs[0])
      
      // Get return value from ABI method
      const returnValue = result.methodResults[0].returnValue
      console.log('Return value:', returnValue)
    } catch (error) {
      console.error('Error:', error)
    }
  }

  return (
    <button onClick={handleCall}>Call Contract</button>
  )
}
```
{% endtab %}

{% tab title="Vue" %}
```typescript
<script setup lang="ts">
  import { useWallet } from '@txnlab/use-wallet-vue'
  import algosdk from 'algosdk'

  const {
    activeAddress,
    transactionSigner,
    algodClient
  } = useWallet()

  const handleCall = async () => {
    if (!activeAddress.value) return

    try {
      // Create ATC instance
      const atc = new algosdk.AtomicTransactionComposer()
      
      // Get suggested params
      const suggestedParams = await algodClient.value.getTransactionParams().do()
      
      // Add ABI method call
      const method = algosdk.ABIMethod.fromSignature('hello(string)string')
      atc.addMethodCall({
        sender: activeAddress.value,
        signer: transactionSigner,
        appID: 123,
        method,
        methodArgs: ['World'],
        suggestedParams,
      })

      // Add payment transaction
      const paymentTxn = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
        sender: activeAddress.value,
        receiver: activeAddress.value,
        amount: 1000,
        suggestedParams,
      })
      atc.addTransaction({ txn: paymentTxn, signer: transactionSigner })

      // Execute transaction group
      const result = await atc.execute(algodClient.value, 4)
      console.log('Transaction confirmed:', result.txIDs[0])
      
      // Get return value from ABI method
      const returnValue = result.methodResults[0].returnValue
      console.log('Return value:', returnValue)
    } catch (error) {
      console.error('Error:', error)
    }
  }
</script>

<template>
  <button @click="handleCall">Call Contract</button>
</template>
```
{% endtab %}

{% tab title="Solid" %}
```tsx
import { useWallet } from '@txnlab/use-wallet-solid'
import algosdk from 'algosdk'

function CallContractAtc() {
  const {
    activeAddress,
    transactionSigner,
    algodClient
  } = useWallet()

  const handleCall = async () => {
    if (!activeAddress()) return

    try {
      // Create ATC instance
      const atc = new algosdk.AtomicTransactionComposer()
      
      // Get suggested params
      const suggestedParams = await algodClient().getTransactionParams().do()
      
      // Add ABI method call
      const method = algosdk.ABIMethod.fromSignature('hello(string)string')
      atc.addMethodCall({
        sender: activeAddress(),
        signer: transactionSigner,
        appID: 123,
        method,
        methodArgs: ['World'],
        suggestedParams,
      })

      // Add payment transaction
      const paymentTxn = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
        sender: activeAddress(),
        receiver: activeAddress(),
        amount: 1000,
        suggestedParams,
      })
      atc.addTransaction({ txn: paymentTxn, signer: transactionSigner })

      // Execute transaction group
      const result = await atc.execute(algodClient(), 4)
      console.log('Transaction confirmed:', result.txIDs[0])
      
      // Get return value from ABI method
      const returnValue = result.methodResults[0].returnValue
      console.log('Return value:', returnValue)
    } catch (error) {
      console.error('Error:', error)
    }
  }

  return (
    <button onClick={handleCall}>Call Contract</button>
  )
}
```
{% endtab %}

{% tab title="Svelte" %}
```typescript
<script lang="ts">
  import { useWallet } from '@txnlab/use-wallet-svelte'
  import algosdk from 'algosdk'

  const {
    activeAddress,
    transactionSigner,
    algodClient
  } = useWallet()

  const handleCall = async () => {
    if (!activeAddress.current) return

    try {
      // Create ATC instance
      const atc = new algosdk.AtomicTransactionComposer()
      
      // Get suggested params
      const suggestedParams = await algodClient.current.getTransactionParams().do()
      
      // Add ABI method call
      const method = algosdk.ABIMethod.fromSignature('hello(string)string')
      atc.addMethodCall({
        sender: activeAddress.current,
        signer: transactionSigner,
        appID: 123,
        method,
        methodArgs: ['World'],
        suggestedParams,
      })

      // Add payment transaction
      const paymentTxn = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
        sender: activeAddress.current,
        receiver: activeAddress.current,
        amount: 1000,
        suggestedParams,
      })
      atc.addTransaction({ txn: paymentTxn, signer: transactionSigner })

      // Execute transaction group
      const result = await atc.execute(algodClient.current, 4)
      console.log('Transaction confirmed:', result.txIDs[0])
      
      // Get return value from ABI method
      const returnValue = result.methodResults[0].returnValue
      console.log('Return value:', returnValue)
    } catch (error) {
      console.error('Error:', error)
    }
  }
</script>

<button onclick={handleCall}>Call Contract</button>
```
{% endtab %}
{% endtabs %}

For more information, see the [Atomic Transaction Composer guide](https://developer.algorand.org/docs/get-details/atc/) in the Algorand Developer Portal.

#### With AlgoKit Utils

The most powerful way to interact with Algorand is using [AlgoKit Utils](https://github.com/algorandfoundation/algokit-utils-ts)' `AlgorandClient`. This class provides a unified interface for all Algorand functionality, including:

* Smart contract interactions via typed clients
* Transaction creation and composition
* Fee calculations and simulation

Here's the same transaction group (ABI method call + payment) composed using AlgoKit Utils:

{% tabs %}
{% tab title="React" %}
```tsx
import { useWallet } from '@txnlab/use-wallet-react'
import { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { HelloWorldClient } from './artifacts/HelloWorld/client'

function CallContractAlgoKit() {
  const {
    activeAddress,
    transactionSigner,
    algodClient
  } = useWallet()

  const handleCall = async () => {
    if (!activeAddress) return

    try {
      // Initialize AlgorandClient with algodClient and signer from use-wallet
      const algorand = AlgorandClient
        .fromClients({ algod: algodClient })
        .setSigner(activeAddress, transactionSigner)

      // Get typed app client instance
      const client = algorand.client.getTypedAppClientById(HelloWorldClient, {
        appId: 123n,
      })
      
      // Compose and send transaction group
      const result = await client
        .newGroup()
        // Add ABI method call (type-safe!)
        .hello({ args: { name: 'World' } })
        // Add payment transaction
        .addTransaction(
          algorand.createTransaction.payment({
            sender: activeAddress,
            receiver: activeAddress,
            amount: (1000).microAlgo()
          })
        )
        .execute()

      console.log('Transaction confirmed:', result.transaction.txID())
      console.log('Return value:', result.return)
    } catch (error) {
      console.error('Error:', error)
    }
  }

  return (
    <button onClick={handleCall}>Call Contract</button>
  )
}
```
{% endtab %}

{% tab title="Vue" %}
```typescript
<script setup lang="ts">
  import { useWallet } from '@txnlab/use-wallet-vue'
  import { AlgorandClient } from '@algorandfoundation/algokit-utils'
  import { HelloWorldClient } from './artifacts/HelloWorld/client'

  const {
    activeAddress,
    transactionSigner,
    algodClient
  } = useWallet()

  const handleCall = async () => {
    if (!activeAddress.value) return

    try {
      // Initialize AlgorandClient with algodClient and signer from use-wallet
      const algorand = AlgorandClient
        .fromClients({ algod: algodClient.value })
        .setSigner(activeAddress.value, transactionSigner)

      // Get typed app client instance
      const client = algorand.client.getTypedAppClientById(HelloWorldClient, {
        appId: 123n,
      })
      
      // Compose and send transaction group
      const result = await client
        .newGroup()
        // Add ABI method call (type-safe!)
        .hello({ args: { name: 'World' } })
        // Add payment transaction
        .addTransaction(
          algorand.createTransaction.payment({
            sender: activeAddress.value,
            receiver: activeAddress.value,
            amount: (1000).microAlgo()
          })
        )
        .execute()

      console.log('Transaction confirmed:', result.transaction.txID())
      console.log('Return value:', result.return)
    } catch (error) {
      console.error('Error:', error)
    }
  }
</script>

<template>
  <button @click="handleCall">Call Contract</button>
</template>
```
{% endtab %}

{% tab title="Solid" %}
```tsx
import { useWallet } from '@txnlab/use-wallet-solid'
import { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { HelloWorldClient } from './artifacts/HelloWorld/client'

function CallContractAlgoKit() {
  const {
    activeAddress,
    transactionSigner,
    algodClient
  } = useWallet()

  const handleCall = async () => {
    if (!activeAddress()) return

    try {
      // Initialize AlgorandClient with algodClient and signer from use-wallet
      const algorand = AlgorandClient
        .fromClients({ algod: algodClient() })
        .setSigner(activeAddress(), transactionSigner)

      // Get typed app client instance
      const client = algorand.client.getTypedAppClientById(HelloWorldClient, {
        appId: 123n,
      })
      
      // Compose and send transaction group
      const result = await client
        .newGroup()
        // Add ABI method call (type-safe!)
        .hello({ args: { name: 'World' } })
        // Add payment transaction
        .addTransaction(
          algorand.createTransaction.payment({
            sender: activeAddress(),
            receiver: activeAddress(),
            amount: (1000).microAlgo()
          })
        )
        .execute()

      console.log('Transaction confirmed:', result.transaction.txID())
      console.log('Return value:', result.return)
    } catch (error) {
      console.error('Error:', error)
    }
  }

  return (
    <button onClick={handleCall}>Call Contract</button>
  )
}
```
{% endtab %}

{% tab title="Svelte" %}
```typescript
<script lang="ts">
  import { useWallet } from '@txnlab/use-wallet-svelte'
  import { AlgorandClient } from '@algorandfoundation/algokit-utils'
  import { HelloWorldClient } from './artifacts/HelloWorld/client'

  const {
    activeAddress,
    transactionSigner,
    algodClient
  } = useWallet()

  const handleCall = async () => {
    if (!activeAddress.current) return

    try {
      // Initialize AlgorandClient with algodClient and signer from use-wallet
      const algorand = AlgorandClient
        .fromClients({ algod: algodClient.current })
        .setSigner(activeAddress.current, transactionSigner)

      // Get typed app client instance
      const client = algorand.client.getTypedAppClientById(HelloWorldClient, {
        appId: 123n,
      })
      
      // Compose and send transaction group
      const result = await client
        .newGroup()
        // Add ABI method call (type-safe!)
        .hello({ args: { name: 'World' } })
        // Add payment transaction
        .addTransaction(
          algorand.createTransaction.payment({
            sender: activeAddress.current,
            receiver: activeAddress.current,
            amount: (1000).microAlgo()
          })
        )
        .execute()

      console.log('Transaction confirmed:', result.transaction.txID())
      console.log('Return value:', result.return)
    } catch (error) {
      console.error('Error:', error)
    }
  }
</script>

<button onclick={handleCall}>Call Contract</button>
```
{% endtab %}
{% endtabs %}

For more information, see:

* [AlgoKit Utils (GitHub)](https://github.com/algorandfoundation/algokit-utils-ts)
* [AlgorandClient documentation](https://github.com/algorandfoundation/algokit-utils-ts/blob/main/docs/capabilities/algorand-client.md)
* [Application Client Usage documentation](https://github.com/algorandfoundation/algokit-client-generator-ts/blob/main/docs/usage.md)
* [TransactionComposer documentation](https://github.com/algorandfoundation/algokit-utils-ts/blob/main/docs/capabilities/transaction-composer.md)

### Estimating Fees

Post-quantum (Falcon-1024) accounts pay more per transaction: each transaction authorized by a Falcon key costs an extra 2× the minimum fee, so a 0 ALGO payment from a Falcon account needs 3,000 µALGO when the minimum fee is 1,000. The suggested params from `getTransactionParams()` don't know who will sign, so a transaction built with the suggested fee is rejected when a Falcon account signs it.

To find the fee a transaction needs, simulate it before signing. `useWallet` also returns an `emptyTransactionSigner`, a `TransactionSigner` that doesn't prompt the wallet: it returns each transaction with its sender's empty signature (the one the wallet advertised for the account when it connected), and the results can't be submitted. Simulating with `allowEmptySignatures` (and `fixSigners`, for rekeyed accounts) reports the group's `groupUsage`, its fee requirement in millionths of the minimum fee, counting the transactions that ran.

That's the group's full requirement only when the simulation succeeds. An app call's inner transactions are paid from the fees the group pays. When those run out, the simulation stops at the first inner transaction that can't be paid, and `groupUsage` doesn't count it or any inner transaction after it (top-level transactions are always counted). To count everything, simulate with extra fee so the whole group runs, then set the fee from `groupUsage`, which doesn't grow with the surplus.

```typescript
import algosdk from 'algosdk'

async function estimateFee(
  client: algosdk.Algodv2,
  txn: algosdk.Transaction,
  emptySigner: algosdk.TransactionSigner,
  minFee: bigint,
  // Extra minimum fees to simulate with: 2 covers a Falcon signer. For an
  // app call, add 1 for each inner transaction it may make
  extraMinFees = 2
) {
  // Simulate a copy that pays enough for every transaction to run
  const simTxn = algosdk.decodeUnsignedTransaction(algosdk.encodeUnsignedTransaction(txn))
  simTxn.fee = txn.fee + BigInt(extraMinFees) * minFee

  const atc = new algosdk.AtomicTransactionComposer()
  atc.addTransaction({ txn: simTxn, signer: emptySigner })
  const { simulateResponse } = await atc.simulate(
    client,
    new algosdk.modelsv2.SimulateRequest({
      txnGroups: [],
      allowEmptySignatures: true,
      fixSigners: true
    })
  )

  // A failed simulation under-reports, so don't return a fee from it
  const { groupUsage, failedAt, failureMessage } = simulateResponse.txnGroups[0]
  if (failedAt) throw new Error(`Simulation failed: ${failureMessage}`)
  if (groupUsage === undefined) return txn.fee
  const fee = BigInt(Math.ceil((groupUsage * Number(minFee)) / 1_000_000))

  // Keep the suggested fee if higher (see per-byte fees below)
  return fee > txn.fee ? fee : txn.fee
}
```

Set the fee on the transaction, then sign it as usual:

```typescript
const { activeAddress, algodClient, signTransactions, emptyTransactionSigner } = useWallet()

const suggestedParams = await algodClient.getTransactionParams().do()
const txn = algosdk.makePaymentTxnWithSuggestedParamsFromObject({
  sender: activeAddress,
  receiver: activeAddress,
  amount: 0,
  suggestedParams
})
txn.fee = await estimateFee(algodClient, txn, emptyTransactionSigner, suggestedParams.minFee)

const signedTxns = await signTransactions([txn])
```

In Vue, Solid and Svelte, pass `algodClient.value`, `algodClient()` or `algodClient.current`. Without a framework adapter, `WalletManager` and each wallet have an `emptyTransactionSigner` too. The [example projects](../resources/example-projects.md) estimate the fee this way before sending.

{% hint style="info" %}
* **App calls:** Inner transactions are paid from the group's fees, and a Falcon signer's surcharge comes out of the same pool, so an app call whose fee covers its inner transactions when an ed25519 account sends it falls short when a Falcon account does. Pass an `extraMinFees` of 2 plus 1 for each inner transaction the call may make, counting those its inner app calls make. If it's too low, the simulation fails with algod's `group fee ... too small` error instead of returning a fee that's too low.
* **Groups:** `groupUsage` covers the whole group, and fees pool across a group, so one transaction can pay the total. Put the extra fee on that transaction when simulating: 2 minimum fees for each Falcon signer in the group, plus 1 for each inner transaction. A group ID depends on the fees, so build the group again after simulating rather than changing fees on transactions that already have one.
* **Low balances:** The extra fee is only simulated, but the payer has to cover it: if it would take the payer below its minimum balance, the simulation fails.
* **Unknown account types:** If a wallet doesn't advertise an account's empty signature, `emptyTransactionSigner` leaves the signature off and the simulation counts the sender as an ed25519 account.
* **Per-byte fees:** Under congestion, algod suggests a fee per byte, which algosdk sizes for an ed25519 signature. A Falcon public key and signature add about 3 KB that it doesn't count.
{% endhint %}
