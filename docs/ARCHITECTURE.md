# Architecture

> Living overview of how this system fits together. It's updated in the same PR as any change to modules, data flow or external services, so what's on the default branch always matches the code.
>
> **Coming back after a while?** Read the [Architecture changelog](#architecture-changelog) first.

_Last updated: 2026-12-31, spec: issue #29_

The terms used here (build, task, task cache, deployment, snapshot folder,
origin, mark) are defined in [scripts/GLOSSARY.md](../scripts/GLOSSARY.md). What was observed on
a workspace and what was not is in the [README](../README.md).

## System context

One owner works from a checkout of this repo and a signed-in Databricks CLI.
There is no server of our own: the repo's commands drive the CLI, and the
Databricks workspace runs the apps.

```mermaid
flowchart LR
  owner(["Owner"]) --> commands["Repo commands<br/>pnpm scripts on the owner's machine"]
  commands --> cli["Databricks CLI"]
  cli --> workspace["Databricks workspace<br/>Free Edition"]
  workspace --> npm["npm registry<br/>install on deploy"]
  viewer(["Signed-in workspace user"]) --> workspace
  commands --> localcache[("Task cache<br/>in the checkout")]
  ci["GitHub Actions<br/>checks and PR review"] -.-> commands
  ci --> cicache[("Actions cache<br/>the task cache, one entry for each commit")]
  ci --> reviewer["External reviewer<br/>OpenAI model through Codex"]
```

GitHub Actions runs the pre-merge checks, and sends each pull request to an
external reviewer that posts its review as a PR comment. It never signs in to
the workspace. It keeps the task cache between runs in the platform's cache; no
remote cache service is used.

## Containers and modules

```mermaid
flowchart TB
  subgraph repo["pnpm monorepo"]
    subgraph shared["Shared packages"]
      ui["@orchard/ui"]
      data["@orchard/data"]
    end
    subgraph apps["Apps (AppKit)"]
      app1["harvest-board"]
      app2["cider-tally"]
    end
    runner["Task runner (Turborepo)<br/>typecheck, test and build tasks"]
    taskcache[("Task cache<br/>.turbo/cache")]
    check["check<br/>lint, then every task"]
    subgraph cmds["Commands (scripts/)"]
      build["build:app<br/>never cached"]
      deploy["deploy:app<br/>with the guard"]
      rollback["rollback:app"]
      mark["mark:app"]
      decisions["Decisions<br/>pure, no workspace"]
      helpers["CLI helpers<br/>calls and output cleaning"]
    end
    folder["Deployable app folder<br/>with build info"]
  end

  subgraph workspace["Databricks workspace"]
    wsfolder["App's workspace folder<br/>emptied on each deploy"]
    marks[("Marks file<br/>one for each app")]
    dbapp["Databricks App<br/>one for each app"]
    history["Deployment history"]
    snapshots[("Snapshot folders<br/>one for each deployment")]
  end

  ui --> apps
  data --> apps
  apps -- "inner build" --> runner
  shared -- "source, in the app's task keys" --> runner
  runner -- "restore and save" --> taskcache
  check --> runner
  build --> runner
  build --> folder
  deploy --> build
  deploy --> decisions
  rollback --> decisions
  mark --> decisions
  deploy --> helpers
  rollback --> helpers
  mark --> helpers
  helpers -- "upload" --> wsfolder
  helpers -- "read and write" --> marks
  helpers -- "deploy, start, read" --> dbapp
  dbapp --> history
  wsfolder -- "copied on deploy" --> snapshots
  snapshots -- "deployed again by a rollback" --> dbapp
```

| Module               | Responsibility                                                                                                                                                                                                                     | Key paths                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Apps                 | One Databricks App each: an AppKit server and a React client.                                                                                                                                                                      | `apps/*`                                                                                  |
| Shared packages      | UI and data the apps import as TypeScript source; no build step of their own.                                                                                                                                                      | `packages/ui`, `packages/data`                                                            |
| App template         | Source for `databricks apps init`.                                                                                                                                                                                                 | `templates/orchard-app`                                                                   |
| Task runner          | Runs each project's type check, tests and build, and the root's, as tasks. Restores a task from the task cache when nothing in its key changed. Lint is outside it.                                                                | `turbo.json`, the root `turbo` script                                                     |
| Build                | Builds one app into its deployable app folder, with shared code compiled in, and writes its build info. Gets the app's inner build from the task runner; the rest runs every time.                                                 | `scripts/build-app.ts`, `scripts/build-info.ts`                                           |
| Deploy               | Builds, runs the guard, uploads, deploys, and holds the app to the success rule.                                                                                                                                                   | `scripts/deploy-app.ts`, `scripts/deploy-folder.ts`                                       |
| Rollback and marking | Reads the history and marks, picks a target, marks the build left, deploys a snapshot folder.                                                                                                                                      | `scripts/rollback-app.ts`, `scripts/mark-app.ts`, `scripts/history.ts`                    |
| Decisions            | Everything that needs no workspace: tracing an origin, choosing a target, bad or not, the guard's match, parsing marks, shaping the history.                                                                                       | `scripts/rollback.ts`, `scripts/marks.ts`, `scripts/deploy-guard.ts`, `scripts/deploy.ts` |
| Marks store          | The only code that knows where marks are kept, so that a service could take the file's place.                                                                                                                                      | `scripts/marks-store.ts`                                                                  |
| CLI helpers          | The one way of calling the Databricks CLI, reading arguments and cleaning output of profile, host, user and URLs.                                                                                                                  | `scripts/cli.ts`                                                                          |
| Checks               | Deploy isolation, the agent diff check, and the tests, which run the commands against a stand-in CLI. The tests that build real apps work in a temporary copy of the repo. Other tests hold the task keys to what each task reads. | `scripts/check-*.ts`, `tests/`                                                            |

## Key flows

### Deploy one app

```mermaid
sequenceDiagram
  actor O as Owner
  participant D as deploy:app
  participant B as build:app
  participant T as Task runner
  participant W as Workspace files
  participant A as Databricks App
  O->>D: deploy:app for one app
  D->>B: build the app
  B->>T: the app's build task
  T-->>B: build output, run or restored from the task cache
  B-->>D: deployable app folder with build info
  D->>W: read the app's marks
  alt build hash is marked bad, and no --force
    D-->>O: refused, nothing uploaded
  else
    D->>W: empty the app's folder, upload the build
    D->>A: create or start if needed, then deploy the folder
    A->>W: copy the source into a new snapshot folder
    D->>A: read state
    D-->>O: running, or an error with the app's logs
  end
```

### Run the checks

```mermaid
sequenceDiagram
  actor O as Owner or CI
  participant C as check
  participant T as Task runner
  participant K as Task cache
  O->>C: pnpm run check
  C->>C: lint, never cached
  loop type check, tests, app builds
    C->>T: every task of the stage
    T->>T: work out each task's key
    alt the cache holds the key
      K-->>T: restore the output and the log
    else
      T->>T: run the task
      T->>K: save the result, if it passed
    end
  end
  C-->>O: pass or fail, and how many tasks were restored
```

In CI the cache directory is restored from the Actions cache before this and
saved after it. On a push to `main` the task that installs a built app from the
public registry is forced first, so breakage upstream is noticed. Why every task
is named and none selected by git diff is in
[ADR 0001](adr/0001-ci-relies-on-the-task-cache.md).

### Roll one app back

```mermaid
sequenceDiagram
  actor O as Owner
  participant R as rollback:app
  participant A as Databricks App
  participant W as Workspace files
  O->>R: rollback:app for one app
  R->>A: read the app and its deployment history
  R->>W: read build info from each snapshot folder
  R->>W: read the app's marks
  R->>R: trace origins, pick the target
  alt no target
    R-->>O: error naming the manual route, nothing changed
  else
    R->>W: write the mark for the build being left
    R->>A: start if stopped, deploy the target's snapshot folder
    A->>W: copy it into a new snapshot folder
    R->>A: read state
    R-->>O: the build it went to, and a warning that main is unchanged
  end
```

After a deploy that failed, the build being left is the failed one and the
active build is kept, unless the active build is marked bad. The rules are in
the README, under "After a deploy that failed".

### Mark a build

```mermaid
sequenceDiagram
  actor O as Owner
  participant M as mark:app
  participant A as Databricks App
  participant W as Workspace files
  O->>M: mark:app for one app, --bad or --good
  M->>A: read the app and its deployment history
  M->>W: read build info and the marks
  M->>M: trace the deployment to its origin
  M->>W: write the marks
  M-->>O: the resulting history
```

It deploys, starts and stops nothing.

## Data model

The repo stores no data of its own. The platform holds the deployments and
snapshot folders; the marks file is the one piece of state the commands add.
The task cache is not in this model: it holds only results that can be made
again, and deleting it loses nothing.

```mermaid
erDiagram
  APP ||--o{ DEPLOYMENT : "has, most recent only"
  APP ||--o| MARKS_FILE : "has"
  MARKS_FILE ||--o{ MARK : "holds"
  DEPLOYMENT ||--o| SNAPSHOT_FOLDER : "copied into"
  SNAPSHOT_FOLDER ||--o| BUILD_INFO : "carries"
  DEPLOYMENT }o--o| DEPLOYMENT : "rollback of"
  MARK }o--|| DEPLOYMENT : "names an origin"
  DEPLOYMENT {
    string deployment_id
    string create_time
    string state
    string source_code_path
  }
  BUILD_INFO {
    string commit
    boolean dirty
    string buildHash
    string builtAt
  }
  MARK {
    string originId
    string commit
    string buildHash
    string markedAt
  }
```

- A rollback deployment's source path is the snapshot folder of the deployment
  it copied, whose last segment is that deployment's id. Following that link
  reaches the origin.
- A deployment is bad when a mark names its origin, or records its build hash.
- A mark can name an origin the history no longer holds.
- The marks file is `<app>.marks.json`, beside the app's folder in the deploying
  user's workspace folder. An app name has no `.`, so no app's folder can have
  that name. Its shape is `{ "version": 1, "marks": [...] }`.

## External services and config

| Service                               | Used for                                                                                                                                                | Config / env vars                                                                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Databricks workspace (Free Edition)   | Runs each app as a Databricks App; holds the deployment history, the snapshot folders, the uploaded builds and the marks files.                         | Reached only through the CLI.                                                                                                                                                         |
| Databricks CLI                        | Every call to the workspace: `apps`, `workspace` and `current-user` commands.                                                                           | `--profile <profile>` or `DATABRICKS_CONFIG_PROFILE`; signed in with `databricks auth login`.                                                                                         |
| npm registry                          | The platform installs each deployment's dependencies on deploy; the checks install a built folder.                                                      | None. Proxy and registry variables are not passed to tasks.                                                                                                                           |
| GitHub Actions                        | The pre-merge checks (`pnpm run check`). No deploys.                                                                                                    | `.github/workflows/checks.yml`                                                                                                                                                        |
| GitHub Actions cache                  | Keeps the task cache between CI runs, one entry for each commit. A pull request reads its own entries and `main`'s.                                     | `actions/cache` restore and save steps in the checks workflow; path `.turbo/cache`. No secret.                                                                                        |
| Turborepo (local, no service)         | The task runner and the task cache. No remote cache and no account.                                                                                     | `turbo.json`; the root `turbo` script sets `TURBO_TELEMETRY_DISABLED`, `TURBO_ENV_MODE=strict` and `TASK_NODE_VERSION`. Call it only as `pnpm run turbo`.                             |
| External review (Codex, Azure OpenAI) | An independent review of each pull request by a non-Claude model, posted as a PR comment. Runs when a PR opens and when the `re-review` label is added. | `.github/workflows/codex-review.yml`, `.github/codex/review.md`; secret `OPENAI_API_KEY`; optional variables `CODEX_RESPONSES_ENDPOINT`, `CODEX_REVIEW_MODEL`, `CODEX_REVIEW_EFFORT`. |

Running an app locally needs a gitignored `.env` in the app
(`DATABRICKS_CONFIG_PROFILE`, `DATABRICKS_APP_PORT`, `FLASK_RUN_HOST`); see the
README's setup.

Tasks run with only the environment variables `turbo.json` declares for them.
An app's build is declared none that would make it contact a workspace, with
one gap: the AppKit CLI loads the app's own `.env` by itself (see the README's
limits).

What the architecture depends on and does not control:

- The platform's snapshot folders and deployment history. Their retention is
  not documented, and deploying a snapshot folder again is observed behavior,
  not a documented feature.
- `npm install` on every deploy, with no lockfile in the deployable app folder,
  so a rollback restores the app's code and not its exact dependency tree.

## Architecture changelog

Newest first. One line per PR that changed the architecture: what changed and why, with links to the PR and any ADR.

- 2026-12-31: Task runner and task cache. Type checks, tests and app builds now run as Turborepo tasks, restored from a local task cache when their inputs are unchanged; `build:app` gets its inner build the same way and is itself never cached. CI keeps the cache in the Actions cache and still runs every task. The tests that build real apps moved to a temporary copy of the repo. Build hashes are unchanged. Spec: issue #29, [ADR 0001](adr/0001-ci-relies-on-the-task-cache.md). PR: to be filled in when it opens.
- 2026-12-29: External review. Added the Codex review workflow: each pull request is reviewed by an OpenAI model, which reads the checkout read-only and posts a PR comment. A new external service and a new secret, `OPENAI_API_KEY`. PR #28.
- 2026-12-29: Per-app rollback. Added `rollback:app`, `mark:app` and the guard in `deploy:app`; builds now carry build info; marks are new state, kept in one workspace file for each app; rollback depends on the platform's snapshot folders. Recovering one app from a bad shared change no longer needs a rebuild. PR #28, spec: issue #18.
- 2026-12-27: Initial architecture, written down with the change above: a pnpm monorepo of AppKit apps and shared packages, each app built into its own deployable app folder and deployed as its own Databricks App. Spec: issue #1 (PR #16).
