// Approves a staged use-wallet release on npm, then publishes its draft
// GitHub release. Run locally by the maintainer after the release workflow
// has staged the packages:
//
//   pnpm release:approve [version] [--dry-run]
//
// version defaults to the newest v* tag on origin. --dry-run checks what's
// staged without approving anything.
//
// Before approving, every package must be staged exactly once for this
// version, with the expected dist-tag, and its tarball must contain the
// right name and version and no workspace: references. Approval goes in
// dependency order (core, wallet adapters, framework adapters), and npm asks
// for 2FA on each one.

import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  findWorkspaceRefs,
  getPublishGroups,
  isPublished,
  readTarballManifest,
  rootDir
} from './lib/packages.mjs'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const version = (args.find((arg) => !arg.startsWith('--')) ?? latestRemoteTag()).replace(/^v/, '')
const gitTag = `v${version}`
const distTag = version.includes('-') ? 'next' : 'latest'

if (!remoteTagExists(gitTag)) {
  fail(`Tag ${gitTag} doesn't exist on origin. Only approve versions the release workflow tagged.`)
}

// Run npm outside the repo so its project .npmrc doesn't add warnings
const repo = 'TxnLab/use-wallet'

// pnpm passes its own settings to scripts as npm_config_* env vars, which
// npm doesn't recognize and warns about on every call
const npmEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.toLowerCase().startsWith('npm_config_'))
)

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'use-wallet-approve-'))
// Kept until exit: npm stage approve also runs here
process.on('exit', () => fs.rmSync(workDir, { recursive: true, force: true }))
const packages = getPublishGroups().flatMap((group) => group.packages)

console.log(`Checking ${packages.length} packages for ${gitTag} (dist-tag "${distTag}")\n`)

const toApprove = []
const problems = []

for (const pkg of packages) {
  const spec = `${pkg.name}@${version}`

  if (isPublished(pkg.name, version)) {
    console.log(`  ✓ ${spec}  already published`)
    continue
  }

  const items = npmJson(['stage', 'list', pkg.name, '--json']).filter(
    (item) => item.version === version
  )
  if (items.length === 0) {
    problems.push(`${spec} isn't staged`)
    continue
  }
  if (items.length > 1) {
    const ids = items.map((item) => item.id).join(', ')
    problems.push(`${spec} is staged ${items.length} times (${ids}). Reject the extras first.`)
    continue
  }

  const [item] = items
  if (item.tag !== distTag) {
    problems.push(`${spec} is staged with dist-tag "${item.tag}", expected "${distTag}"`)
    continue
  }

  const issues = inspectTarball(item, pkg.name)
  if (issues.length > 0) {
    problems.push(`${spec}: ${issues.join('; ')}`)
    continue
  }

  const stagedBy = item.actorType ? `${item.actor} (${item.actorType})` : item.actor
  console.log(`  • ${spec}  staged ${item.createdAt} by ${stagedBy}, shasum ${item.shasum}`)
  toApprove.push({ spec, item })
}

if (problems.length > 0) {
  console.error('\nNothing was approved. Fix these first:')
  for (const problem of problems) console.error(`  ✗ ${problem}`)
  process.exit(1)
}

if (dryRun) {
  console.log(`\nDry run: ${toApprove.length} package(s) ready to approve.`)
  process.exit(0)
}

if (toApprove.length > 0) {
  const answer = await ask(`\nApprove ${toApprove.length} package(s) for ${gitTag}? [y/N] `)
  if (answer !== 'y') fail('Cancelled. Nothing was approved.')

  for (const [index, { spec, item }] of toApprove.entries()) {
    console.log(`\nApproving ${spec}`)
    const result = spawnSync('npm', ['stage', 'approve', item.id], {
      cwd: workDir,
      env: npmEnv,
      stdio: 'inherit'
    })
    if (result.status !== 0) {
      const remaining = toApprove.slice(index).map((entry) => entry.spec)
      const reason = result.error ? ` (${result.error.message})` : ''
      fail(
        `Approving ${spec} failed${reason}. Still staged: ${remaining.join(', ')}.\n` +
          `Run this script again to approve them.`
      )
    }
  }

  // The registry can take a moment to serve a newly approved version
  let missing = packages.filter((pkg) => !isPublished(pkg.name, version))
  for (let attempt = 1; missing.length > 0 && attempt <= 6; attempt++) {
    console.log(`Waiting for npm to show ${missing.length} package(s)...`)
    await sleep(5000)
    missing = missing.filter((pkg) => !isPublished(pkg.name, version))
  }
  if (missing.length > 0) {
    fail(`Approved, but not visible on npm yet: ${missing.map((pkg) => pkg.name).join(', ')}`)
  }
  console.log(`\nAll ${packages.length} packages are published at ${version}.`)
} else {
  console.log('\nAll packages are already published.')
}

await publishGitHubRelease()

async function publishGitHubRelease() {
  const releasesUrl = `https://github.com/${repo}/releases`
  let release
  try {
    release = JSON.parse(
      execFileSync('gh', ['release', 'view', gitTag, '--repo', repo, '--json', 'isDraft,url'], {
        cwd: rootDir,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe']
      })
    )
  } catch {
    console.log(`\nPublish the draft GitHub release for ${gitTag} at ${releasesUrl}`)
    return
  }

  if (!release.isDraft) {
    console.log(`\nGitHub release ${gitTag} is already published: ${release.url}`)
    return
  }

  const note = distTag === 'latest' ? ' This also posts it to Discord.' : ''
  const answer = await ask(`\nPublish the draft GitHub release ${gitTag}?${note} [y/N] `)
  if (answer !== 'y') {
    console.log(`Left as a draft. Publish it later at ${releasesUrl}`)
    return
  }
  execFileSync('gh', ['release', 'edit', gitTag, '--repo', repo, '--draft=false'], {
    cwd: rootDir,
    stdio: 'inherit'
  })
  console.log(`Published GitHub release ${gitTag}`)
}

function inspectTarball(item, expectedName) {
  execFileSync('npm', ['stage', 'download', item.id], {
    cwd: workDir,
    env: npmEnv,
    stdio: ['ignore', 'ignore', 'pipe']
  })
  const file = fs.readdirSync(workDir).find((name) => name.endsWith(`-${item.id}.tgz`))
  if (!file) return ['download produced no tarball']

  const manifest = readTarballManifest(path.join(workDir, file))
  const issues = []
  if (manifest.name !== expectedName) issues.push(`tarball name is ${manifest.name}`)
  if (manifest.version !== version) issues.push(`tarball version is ${manifest.version}`)
  const workspaceRefs = findWorkspaceRefs(manifest)
  if (workspaceRefs.length > 0) issues.push(`unresolved ${workspaceRefs.join(', ')}`)
  return issues
}

function npmJson(npmArgs) {
  const out = execFileSync('npm', npmArgs, {
    cwd: workDir,
    env: npmEnv,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
  return JSON.parse(out)
}

function latestRemoteTag() {
  // versionsort.suffix sorts v5.2.0-next.5 below v5.2.0, as semver does
  const out = execFileSync(
    'git',
    [
      '-c',
      'versionsort.suffix=-',
      'ls-remote',
      '--tags',
      '--refs',
      '--sort=-v:refname',
      'origin',
      'v*'
    ],
    { cwd: rootDir, encoding: 'utf-8' }
  )
  const ref = out.split('\n')[0]?.split('\t')[1]
  if (!ref) fail('No v* tags found on origin.')
  return ref.replace('refs/tags/', '')
}

function remoteTagExists(tag) {
  const out = execFileSync('git', ['ls-remote', '--tags', '--refs', 'origin', tag], {
    cwd: rootDir,
    encoding: 'utf-8'
  })
  return out.trim().length > 0
}

async function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question(question)
  rl.close()
  return answer.trim().toLowerCase()
}

function fail(message) {
  console.error(message)
  process.exit(1)
}
