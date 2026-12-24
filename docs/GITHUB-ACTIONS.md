# GitHub Actions audit

The `Checks` workflow runs formatting, linting, TypeScript, build, unit
tests, browser tests, and import end-to-end tests for pushes and pull
requests.

## Current protections

- **Node.js runtime:** `.nvmrc` pins Node.js 24, and `actions/setup-node`
  reads that file in every job.
- **Concurrency:** newer runs for the same branch cancel older runs.
- **Job timeouts:** the workflow stops hung jobs instead of waiting for
  the runner limit.
- **Action pinning:** third-party actions are pinned to immutable commit
  SHAs, with their release tags recorded as comments.
- **Least-privilege permissions:** workflow permissions are limited to
  read access for repository contents and pull requests.
- **Failure artifacts:** browser and import Playwright runs upload
  failure output for investigation.

## Resolved warning

GitHub Actions previously warned that Node.js 20 was deprecated. The
workflow now uses current checkout, setup-node, and artifact actions,
and setup-node installs the Node.js 24 runtime pinned by `.nvmrc`.

The latest successful Checks run (`51104235523`) completed all jobs:
static, browser shard 1, browser shard 2, import, and the aggregate
`checks` job.

## Remaining npm warning

The npm install log can report:

```text
prebuild-install@7.1.3: No longer maintained
```

This package is transitive: `better-sqlite3` depends on it. It is not a
GitHub Actions runtime warning and does not currently fail CI. Upgrading
`better-sqlite3` or removing it requires a focused compatibility check
because it is used by the local Prisma setup and native test database.

## Maintenance

- Keep `actions/*` SHAs aligned with reviewed release tags.
- When updating Node.js, change `.nvmrc`, package `engines`, and
  `@types/node` together.
- Recheck the node and action logs after dependency or workflow updates.
- Investigate flaky browser tests before increasing timeouts.
