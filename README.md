# databricks-apps-monorepo

A proof of concept: one pnpm monorepo as the home for several Databricks Apps,
with shared packages for UI and data and each app deployed on its own. The
full plan is the
spec in GitHub issue #1.

## Layout

| Path                 | Contents                                            |
| -------------------- | --------------------------------------------------- |
| `apps/*`             | One Databricks App each.                            |
| `apps/harvest-board` | App 1: the default AppKit template, one page.       |
| `packages/*`         | Shared packages the apps import.                    |
| `packages/data`      | `@orchard/data`: hard-coded rows, no data services. |

There is no task runner. Shared packages export TypeScript source, so they have
no build step of their own.

## Setup

You need Node.js 22 or later and pnpm 12.19 or later.

```sh
pnpm install   # also installs the git pre-commit hook
```

The checks need no Databricks account. Running an app does: sign in with the
Databricks CLI (`databricks auth login`), then create `apps/harvest-board/.env`
(gitignored) containing:

```sh
DATABRICKS_CONFIG_PROFILE=<profile>
DATABRICKS_APP_PORT=8000
FLASK_RUN_HOST=localhost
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

To run app 1, which serves <http://localhost:8000>:

| Command                                 | What it does                        |
| --------------------------------------- | ----------------------------------- |
| `pnpm --filter harvest-board run dev`   | Development server with hot reload. |
| `pnpm --filter harvest-board run build` | Production build.                   |
| `pnpm --filter harvest-board run start` | Serve the production build.         |

The pre-commit hook (lefthook) runs Biome on staged files and re-stages what it
fixes.

Every app must define `build` and `typecheck` scripts, and every shared package
a `typecheck` script; the checks fail otherwise.

## Findings

Observed on December 27, 2026 with Databricks CLI 1.33.0, AppKit (`appkit` and
`appkit-ui`) 0.84.0, pnpm 12.19.0 and Node.js 26.13.1, on macOS. Nothing has
been deployed yet.

### Does AppKit ship a table component?

Yes, two, but the richer one needs a SQL warehouse query. From the installed
`@databricks/appkit-ui` 0.84.0:

- `Table`, `TableHeader`, `TableRow`, `TableHead`, `TableBody`, `TableCell` and
  others: styled primitives with no sorting.
- `DataTable`: click-to-sort headers, filtering and paging, but `queryKey` is a
  required prop and the rows come from an analytics query. It has no prop that
  accepts local rows, so it cannot show the rows from `@orchard/data`.

AppKit 0.117.1 was the latest on npm that day. The CLI still scaffolded 0.84.0:
its cached compatibility manifest maps CLI 1.30.0 and later to that version.
Whether a newer `DataTable` accepts local rows was not checked.

### Can an AppKit app start without workspace credentials?

No, neither `dev` nor `start`. With no `.env`, no `DATABRICKS_*` variables and
an empty CLI config file, both print `Databricks authentication failed.` and
never listen on the port. `start` then exits with status 0, because the
generated `server.ts` only logs the error; `dev` keeps watching for changes.

The production build and the template's example test (which uses
`@databricks/appkit/testing`) do not start the app this way, and run without
`.env`.

### Does `databricks apps init` need a signed-in profile?

It needs credentials it can resolve, but they do not have to work. With no
`DATABRICKS_*` variables and an empty config file it stops with `default auth:
cannot configure default credentials`. With a profile that had a made-up host
and a placeholder token it created the project, so no live sign-in was checked
(with no extra plugins selected). It writes the profile name to `.env` and the
workspace URL to `databricks.yml`.

App 1 was created with:

```sh
databricks apps init --name harvest-board --output-dir apps --skip-install \
  --profile <profile>
```

### What did the default template need to live in a pnpm workspace?

The scaffold is its own pnpm root. These changes made it a workspace member:

- Deleted the app's `pnpm-workspace.yaml` and `pnpm-lock.yaml`. Its `allowBuilds`
  and `overrides` moved to the root `pnpm-workspace.yaml`. The overrides now
  apply to the whole workspace, so the root test runner also gets
  `rolldown-vite` in place of `vite`.
- Deleted `.npmrc`. Its one setting, `enable-pre-post-scripts`, was not needed:
  pnpm 12.19.0 ran `prebuild` before `build` without it.
- Removed the `packageManager` pin (`pnpm@11.0.8`), so the root pin is the only
  one.

One step of a default `init` was skipped along with the install:
`appkit setup --write`, which creates or updates a `CLAUDE.md` pointing at the
agent guides inside the AppKit packages. It has not been run, so app 1 has no
`CLAUDE.md`. pnpm also reports agent skills from `@databricks/appkit` awaiting
approval; none were approved.

Changes made for this repo's own rules:

- Removed ESLint and Prettier: config files, dependencies and the `lint` and
  `format` scripts.
- Reformatted with Biome. By hand: a `<title>` in `favicon.svg`, and a null
  check instead of a non-null assertion in `main.tsx`.
- Removed `workspace.host` from `databricks.yml`. It cannot be a bundle
  variable, so the CLI has to get it from `--profile` or `DATABRICKS_HOST`.

The build rewrites a tracked file: `prebuild` runs `appkit plugin sync`, which
regenerates `appkit.plugins.json` in its own format (and puts
`{{.projectName}}` back in one description). The generated form is committed and
Biome skips that file.
