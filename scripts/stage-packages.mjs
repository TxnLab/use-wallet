// Stages every publishable package on npm for a maintainer to approve.
// Runs in the release workflow as semantic-release's publishCmd. Nothing
// goes live until each staged version is approved with 2FA, normally with
// scripts/approve-staged.mjs.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  findWorkspaceRefs,
  getPublishGroups,
  isPublished,
  readTarballManifest,
  rootDir
} from './lib/packages.mjs'

const groups = getPublishGroups()
const version = groups[0].packages[0].version

// Prerelease versions (from the next branch) use the 'next' dist-tag
const tag = version.includes('-') ? 'next' : 'latest'

const packRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'use-wallet-stage-'))
const staged = []
let hasErrors = false

console.log(`Staging ${version} with dist-tag "${tag}"`)

for (const group of groups) {
  console.log(`\nStaging ${group.name}...`)

  for (const pkg of group.packages) {
    const id = `${pkg.name}@${pkg.version}`

    try {
      if (pkg.version !== version) {
        throw new Error(`version ${pkg.version} doesn't match core's ${version}`)
      }

      if (isPublished(pkg.name, version)) {
        console.log(`  ✓ ${id} already published, skipping`)
        continue
      }

      // pnpm pack replaces workspace: references with real versions.
      // npm stage publish on a directory would pack with npm, which doesn't.
      const dest = fs.mkdtempSync(path.join(packRoot, 'pkg-'))
      execFileSync('pnpm', ['pack', '--pack-destination', dest], {
        cwd: path.join(rootDir, pkg.dir),
        stdio: 'pipe'
      })
      const tarballs = fs.readdirSync(dest).filter((file) => file.endsWith('.tgz'))
      if (tarballs.length !== 1) {
        throw new Error(`expected one tarball from pnpm pack, found ${tarballs.length}`)
      }
      const tarball = path.join(dest, tarballs[0])

      const manifest = readTarballManifest(tarball)
      if (manifest.name !== pkg.name || manifest.version !== version) {
        throw new Error(`tarball contains ${manifest.name}@${manifest.version}`)
      }
      const workspaceRefs = findWorkspaceRefs(manifest)
      if (workspaceRefs.length > 0) {
        throw new Error(`tarball has unresolved workspace refs: ${workspaceRefs.join(', ')}`)
      }

      const output = execFileSync(
        'npm',
        ['stage', 'publish', tarball, '--provenance', '--access', 'public', '--tag', tag],
        { cwd: rootDir, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }
      )
      const stageId = output.match(/staged with id ([0-9a-f-]{36})/)?.[1] ?? 'unknown'
      staged.push({ id, stageId })
      console.log(`  ✓ ${id} staged (${stageId})`)
    } catch (error) {
      const stderr = error.stderr?.toString().trim()
      console.error(`  ✗ Failed to stage ${id}: ${stderr || error.message}`)
      hasErrors = true
    }
  }
}

fs.rmSync(packRoot, { recursive: true, force: true })

if (staged.length > 0) {
  console.log(`\n${staged.length} package(s) staged. Approve them with:`)
  console.log(`  pnpm release:approve ${version}`)
}

if (hasErrors) {
  console.error('\nSome packages failed to stage. Check the output above.')
  process.exit(1)
}
