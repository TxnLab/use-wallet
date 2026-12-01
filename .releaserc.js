export default {
  tagFormat: 'v${version}',
  branches: ['main', { name: 'next', prerelease: true }],
  plugins: [
    [
      '@semantic-release/commit-analyzer',
      {
        preset: 'angular',
        // Commits that match no rule here fall back to the default rules
        releaseRules: [{ type: 'refactor', release: 'patch' }]
      }
    ],
    [
      '@semantic-release/release-notes-generator',
      {
        // presetConfig.types is a conventionalcommits option; the angular
        // preset ignores it and drops refactor commits from the notes
        preset: 'conventionalcommits',
        presetConfig: {
          types: [
            { type: 'feat', section: 'Features' },
            { type: 'fix', section: 'Bug Fixes' },
            { type: 'refactor', section: 'Code Refactoring', hidden: false },
            { type: 'perf', section: 'Performance Improvements', hidden: false },
            { type: 'docs', hidden: true },
            { type: 'style', hidden: true },
            { type: 'chore', hidden: true },
            { type: 'test', hidden: true },
            { type: 'build', hidden: true },
            { type: 'ci', hidden: true }
          ]
        }
      }
    ],
    ['@semantic-release/changelog', { changelogFile: 'CHANGELOG.md' }],
    [
      '@semantic-release/exec',
      {
        prepareCmd: 'node scripts/update-versions.mjs ${nextRelease.version}',
        // Stages on npm; nothing is live until approved with
        // `pnpm release:approve`
        publishCmd: 'node scripts/stage-packages.mjs'
      }
    ],
    // A draft until the npm packages are approved; scripts/approve-staged.mjs
    // publishes it, which also triggers the Discord announcement
    ['@semantic-release/github', { draftRelease: true }],
    [
      '@semantic-release/git',
      {
        assets: [
          'CHANGELOG.md',
          'packages/core/package.json',
          'packages/wallets/*/package.json',
          'packages/frameworks/*/package.json'
        ],
        message: 'chore(release): ${nextRelease.version} [skip ci]'
      }
    ]
  ]
}
