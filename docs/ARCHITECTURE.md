# Architecture

> Living overview of how this system fits together. It's updated in the same PR as any change to modules, data flow or external services, so what's on the default branch always matches the code.
>
> **Coming back after a while?** Read the [Architecture changelog](#architecture-changelog) first.

_Last updated: 2027-01-01, spec: issue #30_

The terms used here (build, task, task cache, deployment, snapshot folder,
origin, mark) are defined in [scripts/GLOSSARY.md](../scripts/GLOSSARY.md), and
those for the shared packages as published (library, changeset, release PR,
version run) in [packages/GLOSSARY.md](../packages/GLOSSARY.md). What was
observed on a workspace or on GitHub and what was not is in the
[README](../README.md).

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
  ci["GitHub Actions<br/>checks, PR review and release"] -.-> commands
  ci --> cicache[("Actions cache<br/>the task cache, one entry for each commit")]
  ci --> reviewer["External reviewer<br/>OpenAI model through Codex"]
  ci -- "publishes the libraries" --> registry["Private registry<br/>npm-compatible, the owner's"]
  outside(["App in another repo"]) -- "installs the libraries" --> registry
```

GitHub Actions runs the pre-merge checks, and sends each pull request to an
external reviewer that posts its review as a PR comment. It never signs in to
the workspace. It keeps the task cache between runs in the platform's cache; no
remote cache service is used. On pushes to `main` it also releases the shared
packages as libraries: it keeps a release PR open and publishes to a private
registry whose address and token the owner sets on the repo. Nothing about that
registry is committed, and until it is set nothing is published.

## Containers and modules

```mermaid
flowchart TB
  subgraph repo["pnpm monorepo"]
    subgraph shared["Shared packages (libraries)"]
      ui["@orchard/ui"]
      data["@orchard/data"]
    end
    changesets[("Changesets<br/>.changeset/")]
    subgraph release["Release (scripts/ and workflows)"]
      cscheck["check:changesets<br/>on every PR"]
      relpr["Version run<br/>keeps the release PR"]
      publish["publish:libs<br/>on every push to main"]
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

  registry[("Private registry")]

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
  shared -- "library build, for publishing only" --> runner
  cscheck --> changesets
  changesets --> relpr
  relpr -- "versions and changelogs" --> shared
  shared -- "built and packed" --> publish
  publish --> registry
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

| Module               | Responsibility                                                                                                                                                                                                                                                                                                                                                    | Key paths                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Apps                 | One Databricks App each: an AppKit server and a React client.                                                                                                                                                                                                                                                                                                     | `apps/*`                                                                                                                                    |
| Shared packages      | UI and data. The apps here import them as TypeScript source and compile them in. Each is also a library: it has a version, and a build (tsdown) that is made only to be packed and published, which no app task depends on.                                                                                                                                       | `packages/ui`, `packages/data`                                                                                                              |
| Release              | Versions and publishes the libraries. A check holds each PR to the changeset rules; the version run keeps the release PR; the publish command sends what the registry lacks. One definition of what a library is.                                                                                                                                                 | `.changeset/`, `scripts/changesets.ts`, `scripts/publish-*.ts`, `scripts/libraries.ts`, `.github/workflows/release.yml`, `publish-libs.yml` |
| Leaving the monorepo | Points an app that was copied out of the workspace at the published libraries.                                                                                                                                                                                                                                                                                    | `scripts/use-published-libs.ts`                                                                                                             |
| App template         | Source for `databricks apps init`.                                                                                                                                                                                                                                                                                                                                | `templates/orchard-app`                                                                                                                     |
| Task runner          | Runs each project's type check, tests and build, and the root's, as tasks. Restores a task from the task cache when nothing in its key changed. Lint is outside it.                                                                                                                                                                                               | `turbo.json`, the root `turbo` script                                                                                                       |
| Build                | Builds one app into its deployable app folder, with shared code compiled in, and writes its build info. Gets the app's inner build from the task runner; the rest runs every time.                                                                                                                                                                                | `scripts/build-app.ts`, `scripts/build-info.ts`                                                                                             |
| Deploy               | Builds, runs the guard, uploads, deploys, and holds the app to the success rule.                                                                                                                                                                                                                                                                                  | `scripts/deploy-app.ts`, `scripts/deploy-folder.ts`                                                                                         |
| Rollback and marking | Reads the history and marks, picks a target, marks the build left, deploys a snapshot folder.                                                                                                                                                                                                                                                                     | `scripts/rollback-app.ts`, `scripts/mark-app.ts`, `scripts/history.ts`                                                                      |
| Decisions            | Everything that needs no workspace: tracing an origin, choosing a target, bad or not, the guard's match, parsing marks, shaping the history.                                                                                                                                                                                                                      | `scripts/rollback.ts`, `scripts/marks.ts`, `scripts/deploy-guard.ts`, `scripts/deploy.ts`                                                   |
| Marks store          | The only code that knows where marks are kept, so that a service could take the file's place.                                                                                                                                                                                                                                                                     | `scripts/marks-store.ts`                                                                                                                    |
| CLI helpers          | The one way of calling the Databricks CLI, reading arguments and cleaning output of profile, host, user and URLs.                                                                                                                                                                                                                                                 | `scripts/cli.ts`                                                                                                                            |
| Checks               | Deploy isolation, the agent diff check, and the tests, which run the commands against a stand-in CLI. The tests that build real apps work in a temporary copy of the repo. Other tests hold the task keys to what each task reads. One publishes the libraries to a throwaway registry and installs, type checks and builds an app from it outside the workspace. | `scripts/check-*.ts`, `tests/`                                                                                                              |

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

### Release the libraries

```mermaid
sequenceDiagram
  actor D as Developer
  participant P as Pull request
  participant C as Checks workflow
  participant M as main
  participant R as Release workflow
  participant G as Private registry
  D->>P: a library change, with a changeset
  P->>C: check:changesets
  C-->>P: fails without one, or if it changes a version or drops a changeset
  P->>M: merge
  M->>R: push
  R->>R: version run
  R-->>P: open or update the release PR, when changesets are waiting
  R->>R: check the publish settings
  alt registry or token not set, or a library still at 0.0.0
    R-->>M: skipped, and says why
  else
    R->>G: build, pack and publish each version the registry lacks
  end
  D->>M: merge the release PR: versions raised, changelogs written, changesets gone
  M->>R: push, and the new versions are published
```

The publish step runs on every push to `main`, not only on the merge of the
release PR, and is a no-op when the registry has every version. That is safe
because only the release PR can change a library's version; why, and what it
depends on, is in [ADR 0002](adr/0002-every-push-to-main-publishes.md). The two
jobs are split by what they may do: the one that keeps the release PR can write
to the repo and holds no registry token; the one that publishes holds the token
and can only read the repo. Neither runs a dependency's install script.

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
again, and deleting it loses nothing. A library's version and changelog, and
the changesets waiting to be released, are files in the repo; the published
packages are in the registry.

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

| Service                               | Used for                                                                                                                                                | Config / env vars                                                                                                                                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Databricks workspace (Free Edition)   | Runs each app as a Databricks App; holds the deployment history, the snapshot folders, the uploaded builds and the marks files.                         | Reached only through the CLI.                                                                                                                                                                                           |
| Databricks CLI                        | Every call to the workspace: `apps`, `workspace` and `current-user` commands.                                                                           | `--profile <profile>` or `DATABRICKS_CONFIG_PROFILE`; signed in with `databricks auth login`.                                                                                                                           |
| npm registry                          | The platform installs each deployment's dependencies on deploy; the checks install a built folder.                                                      | None. Proxy and registry variables are not passed to tasks.                                                                                                                                                             |
| Private registry (npm-compatible)     | Holds the published libraries, for apps outside this repo. Any registry that speaks the npm protocol; none is named in the repo.                        | Repository variable `ORCHARD_REGISTRY` (its URL) and repository secret `ORCHARD_TOKEN`, both set by the owner. Unset, publishing is skipped. The same two names in the environment for `pnpm run publish:libs` by hand. |
| GitHub Actions                        | The pre-merge checks (`pnpm run check`, and the changeset check on pull requests), and the release of the libraries on pushes to `main`. No deploys.    | `.github/workflows/checks.yml`, `release.yml`, `publish-libs.yml`. The release needs the repo setting that lets Actions create pull requests.                                                                           |
| Changesets (local, no service)        | Records what kind of change each PR makes to a library, and turns those records into versions and changelogs in the release PR.                         | `.changeset/config.json`; `changesets/action`, pinned by commit, in the release workflow.                                                                                                                               |
| GitHub Actions cache                  | Keeps the task cache between CI runs, one entry for each commit. A pull request reads its own entries and `main`'s.                                     | `actions/cache` restore and save steps in the checks workflow; path `.turbo/cache`. No secret.                                                                                                                          |
| Turborepo (local, no service)         | The task runner and the task cache. No remote cache and no account.                                                                                     | `turbo.json`; the root `turbo` script sets `TURBO_TELEMETRY_DISABLED`, `TURBO_ENV_MODE=strict` and `TASK_NODE_VERSION`. Call it only as `pnpm run turbo`.                                                               |
| External review (Codex, Azure OpenAI) | An independent review of each pull request by a non-Claude model, posted as a PR comment. Runs when a PR opens and when the `re-review` label is added. | `.github/workflows/codex-review.yml`, `.github/codex/review.md`; secret `OPENAI_API_KEY`; optional variables `CODEX_RESPONSES_ENDPOINT`, `CODEX_REVIEW_MODEL`, `CODEX_REVIEW_EFFORT`.                                   |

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
- Two repo settings that no file here can enforce: the changeset check being
  required on `main` with direct pushes blocked, which the publish-on-every-push
  design rests on, and Actions being allowed to create pull requests.

## Architecture changelog

Newest first. One line per PR that changed the architecture: what changed and why, with links to the PR and any ADR.

- 2027-01-01: Publishable libraries. `@orchard/ui` and `@orchard/data` now have versions and a build made only for publishing; the apps here still compile their source in, and the build hashes are unchanged. Changesets record each library change, a release workflow keeps a release PR and publishes to a private registry the owner configures (a new external service, a variable and a secret), and a check keeps versions and changesets to the release PR. An app outside the repo can install the libraries. Spec: issue #30, [ADR 0002](adr/0002-every-push-to-main-publishes.md).
- 2026-12-31: Task runner and task cache. Type checks, tests and app builds now run as Turborepo tasks, restored from a local task cache when their inputs are unchanged; `build:app` gets its inner build the same way and is itself never cached. CI keeps the cache in the Actions cache and still runs every task. The tests that build real apps moved to a temporary copy of the repo. Build hashes are unchanged. Spec: issue #29, [ADR 0001](adr/0001-ci-relies-on-the-task-cache.md). PR #37.
- 2026-12-29: External review. Added the Codex review workflow: each pull request is reviewed by an OpenAI model, which reads the checkout read-only and posts a PR comment. A new external service and a new secret, `OPENAI_API_KEY`. PR #28.
- 2026-12-29: Per-app rollback. Added `rollback:app`, `mark:app` and the guard in `deploy:app`; builds now carry build info; marks are new state, kept in one workspace file for each app; rollback depends on the platform's snapshot folders. Recovering one app from a bad shared change no longer needs a rebuild. PR #28, spec: issue #18.
- 2026-12-27: Initial architecture, written down with the change above: a pnpm monorepo of AppKit apps and shared packages, each app built into its own deployable app folder and deployed as its own Databricks App. Spec: issue #1 (PR #16).
