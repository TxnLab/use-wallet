import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const rootDir = path.resolve(__dirname, '../..')

/**
 * Publishable packages, grouped in dependency order:
 * 1. Core (@txnlab/use-wallet)
 * 2. Wallet adapters (packages/wallets/*), which peer-depend on core
 * 3. Framework adapters (packages/frameworks/*), which pin core exactly
 *
 * Staging and approving both follow this order, so core is never live
 * after a package that requires it.
 */
export function getPublishGroups() {
  return [
    { name: 'core', packages: readPackages(['packages/core']) },
    { name: 'wallet adapters', packages: readPackages(getSubpackageDirs('packages/wallets')) },
    { name: 'framework adapters', packages: readPackages(getSubpackageDirs('packages/frameworks')) }
  ]
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf-8'))
}

/**
 * Whether name@version is live on npm. Staged versions don't count: they
 * aren't visible until approved.
 */
export function isPublished(name, version) {
  try {
    // Prints nothing (and exits 0) when the package exists but the version doesn't
    const out = execFileSync('npm', ['view', `${name}@${version}`, 'version'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
    return out.trim() === version
  } catch (error) {
    if (error.stderr?.toString().includes('E404')) return false
    throw error
  }
}

/** Reads package/package.json out of an npm tarball. */
export function readTarballManifest(tarball) {
  const json = execFileSync('tar', ['-xzOf', tarball, 'package/package.json'], {
    encoding: 'utf-8'
  })
  return JSON.parse(json)
}

/**
 * Lists dependencies still using the pnpm workspace: protocol. pnpm pack
 * replaces these with real versions; npm pack does not, and a package
 * published with them can't be installed.
 */
export function findWorkspaceRefs(manifest) {
  const fields = ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']
  return fields.flatMap((field) =>
    Object.entries(manifest[field] ?? {})
      .filter(([, range]) => String(range).startsWith('workspace:'))
      .map(([dep, range]) => `${field}.${dep}: ${range}`)
  )
}

function getSubpackageDirs(parentDir) {
  const fullPath = path.join(rootDir, parentDir)
  if (!fs.existsSync(fullPath)) return []
  return fs
    .readdirSync(fullPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parentDir, entry.name))
    .sort()
}

function readPackages(dirs) {
  return dirs
    .filter((dir) => fs.existsSync(path.join(rootDir, dir, 'package.json')))
    .map((dir) => {
      const pkg = readJson(path.join(rootDir, dir, 'package.json'))
      return { dir, name: pkg.name, version: pkg.version, private: Boolean(pkg.private) }
    })
    .filter((pkg) => !pkg.private)
}
