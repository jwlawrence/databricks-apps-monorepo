# databricks-apps-monorepo

A proof of concept: one pnpm monorepo as the home for several Databricks Apps,
with shared packages for UI and data and each app deployed on its own. The
[spec](https://github.com/jwlawrence/databricks-apps-monorepo/issues/1) has the
full plan.

## Layout

| Path            | Contents                                            |
| --------------- | --------------------------------------------------- |
| `apps/*`        | One Databricks App each. None yet.                  |
| `packages/*`    | Shared packages the apps import.                    |
| `packages/data` | `@orchard/data`: hard-coded rows, no data services. |

There is no task runner. Shared packages export TypeScript source, so they have
no build step of their own.

## Setup

You need Node.js and pnpm 12.19 or later.

```sh
pnpm install   # also installs the git pre-commit hook
```

## Commands

| Command           | What it does                                  |
| ----------------- | --------------------------------------------- |
| `pnpm run check`  | **The pre-merge checks**: everything below.   |
| `pnpm lint`       | `biome ci` (lint and format, no writes).      |
| `pnpm typecheck`  | `tsc --noEmit` on the root and every package. |
| `pnpm test`       | The test suite (Vitest, `*.test.ts(x)`).      |
| `pnpm build:apps` | Production build of every app.                |
| `pnpm format`     | Apply Biome's safe fixes.                     |

The pre-commit hook (lefthook) runs Biome on staged files and re-stages what it
fixes.

Every app must define `build` and `typecheck` scripts, and every shared package
a `typecheck` script; the checks fail otherwise.

## Findings

Nothing recorded yet.
