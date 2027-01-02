# databricks-apps-monorepo

A proof of concept: one pnpm monorepo as the home for several Databricks Apps,
with shared packages for UI and data and each app deployed on its own. The
full plan is the spec in GitHub issue #1. Per-app rollback, added afterwards, is
the spec in issue #18, and publishing the shared packages as versioned
libraries is the spec in issue #30.

This README is the POC's result. The [results](#results) come first, then the
[path to production](#path-to-production) as it stands today, how to
repeat them, the evidence, what the POC cannot show, and the
[next steps](#next-steps-if-the-platform-goes-forward) if the platform goes
forward. How the parts fit together, with the deploy and rollback flows, is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The terms used for builds and
rollbacks, and for libraries and releases, are in
[scripts/GLOSSARY.md](scripts/GLOSSARY.md).

## Results

| Pass/fail point                                                   | Result                                                                                                                                                                      |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Do two apps import the same shared packages?                   | **Pass.** [Evidence](#point-1-do-two-apps-import-the-same-shared-packages)                                                                                                  |
| 2. Is each app built and deployed as its own Databricks App?      | **Pass.** [Evidence](#point-2-is-each-app-built-and-deployed-as-its-own-databricks-app)                                                                                     |
| 3. Does one shared change reach both apps, with separate deploys? | **Pass.** [Evidence](#point-3-does-one-shared-change-reach-both-apps-with-separate-deploys)                                                                                 |
| 4. Does a coding agent reuse the shared packages?                 | **Pass, with caveats.** The control run without the guidance also passed: existing code was enough here. [Evidence](#point-4-does-a-coding-agent-reuse-the-shared-packages) |

Everything ran on Databricks Free Edition; the free trial was not needed.
Deploying from GitHub Actions was [cut](#cut-order-and-what-was-not-done), and
the checks workflow first ran on the pull request for per-app rollback (#28).

## How it fits together

```mermaid
flowchart LR
  template["templates/orchard-app<br/>app template"]

  subgraph repo["pnpm monorepo"]
    subgraph shared["Shared packages"]
      ui["@orchard/ui<br/>theme, header, sortable table"]
      data["@orchard/data<br/>hard-coded rows"]
    end
    subgraph apps["Apps (AppKit)"]
      app1["apps/harvest-board"]
      app2["apps/cider-tally"]
    end
  end

  subgraph build["Build step: build:app, one app at a time"]
    folder1["Deployable app folder<br/>build/apps/harvest-board"]
    folder2["Deployable app folder<br/>build/apps/cider-tally"]
  end

  subgraph workspace["Databricks workspace (Free Edition)"]
    target1["Databricks App<br/>harvest-board"]
    target2["Databricks App<br/>cider-tally"]
  end

  template -. "databricks apps init" .-> app2
  ui --> app1
  ui --> app2
  data --> app1
  data --> app2
  app1 -- "compiles shared code in" --> folder1
  app2 -- "compiles shared code in" --> folder2
  folder1 -- "deploy:app harvest-board" --> target1
  folder2 -- "deploy:app cider-tally" --> target2
```

## Layout

| Path                 | Contents                                                              |
| -------------------- | --------------------------------------------------------------------- |
| `apps/*`             | One Databricks App each.                                              |
| `apps/harvest-board` | App 1: AppKit, the shared header and the data in the shared table.    |
| `apps/cider-tally`   | App 2: AppKit, the shared header and a row count, no table.           |
| `templates/*`        | Sources for `databricks apps init`, not workspace members.            |
| `packages/*`         | Shared packages the apps import, also published as libraries.         |
| `packages/data`      | `@orchard/data`: hard-coded rows, no data services.                   |
| `packages/ui`        | `@orchard/ui`: shared theme, header and sortable table.               |
| `.github/workflows`  | CI: `pnpm run check` on PRs and `main`; the libraries' release.       |
| `.changeset/`        | Changesets waiting to be released, and the Changesets configuration.  |
| `scripts/`           | Behind `build:app`, `deploy:app`, `rollback:app`, `mark:app`, checks. |
| `tests/`             | Tests of the folder, scripts, diff check and lint rule.               |
| `docs/`              | The architecture doc, decision records, and notes for coding agents.  |
| `turbo.json`         | The tasks the checks run, and what each task's cache key covers.      |
| `build/apps/<name>`  | The deployable app folders (generated, gitignored).                   |

Inside this repo the shared packages export TypeScript source, and each app's
build compiles them in. Each is also a library with a version and a build of
its own, which is made only to publish it for apps elsewhere; no app here
depends on that build. See
[Publishing the shared libraries](#publishing-the-shared-libraries). A task
runner (Turborepo) runs the type checks, tests and builds and caches their
results; see [The task cache](#the-task-cache).

`@orchard/ui` exports `AppHeader` (prop: `title`), `SortableTable`
([props](#which-case-held-for-the-shared-table)) and `theme.css`, which an app
imports after `@databricks/appkit-ui/styles.css`. The theme's color token is
`--orchard-brand` (`#9a3412`, in `packages/ui/src/theme.css`). It colors the
header and tints the page, in light and dark mode. Write its value as six
lowercase hex digits that a CSS minifier cannot shorten (not `#aabbcc` or
`#ff0000`), because the tests look for that text in the built styles. React and
AppKit's UI library are peer dependencies, so an app bundles one copy of each.

## Path to Production

How a change gets from an idea to a running app in this repo today, step by
step, and where nothing is in place yet. It is written for a reader who has
not seen the repo before.

The short version: the repo holds several small web apps and the code they
share. Planning, writing, checking and reviewing a change are well covered,
mostly by automatic checks and by AI coding agents working to written rules.
Getting a change onto the platform is one manual command per app. After that,
nothing watches the app.

Terms used below:

- **App:** one web application in `apps/`. Each is deployed on its own as a
  Databricks App, the platform's name for a hosted web app.
- **Shared packages:** code in `packages/` that every app uses: one package
  for UI components and theme, one for data.
- **Workspace:** the Databricks environment the apps are deployed to.
- **Spec and tickets:** a spec is a written plan for a piece of work, kept as
  a GitHub issue. Tickets are the smaller tasks it is split into.
- **Pull request and checks:** a pull request is a proposed change to the
  main branch. Checks are the automatic tests GitHub runs on it.
- **Coding agent:** an AI model that reads the repo and writes or reviews
  code. **AI rules and context** are the files that tell it how to work here.

| Step                    | What happens today                                                                                                                                                         | Automated?                                                                                                                             | How AI rules and context shape it                                                                                                                                          |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Planning                | Each piece of work is written up as a spec and split into tickets before any code is written.                                                                              | No. The owner does it with an AI assistant.                                                                                            | The assistant interviews the owner, writes the spec and cuts the tickets. Files in the repo give the order of the steps, where to file the results and which terms to use. |
| App creation            | A new app is generated from a starter template kept in this repo, so it begins with the shared header, theme and data already connected.                                   | One command, run by a developer.                                                                                                       | The repo's instructions for agents apply to the new app from the start. Nothing guides the creation itself.                                                                |
| Code authoring          | Developers and coding agents build an app's pages from the shared packages. An automatic code check rejects any other UI library, and formatting is fixed on every commit. | The code check and the formatting.                                                                                                     | An instructions file and a step-by-step guide tell an agent to use the shared packages, and to add a missing component there, not in the app.                              |
| Build and testing       | One command checks everything: code style, types, tests and a production build of every app. GitHub runs the same command on every proposed change.                        | Yes, on every pull request.                                                                                                            | Each spec says where the tests go and what they must prove. A command can judge whether an agent's change reused the shared code.                                          |
| Pull request approval   | Nothing reaches the main branch except through a pull request whose checks pass. A second AI model reviews it and comments. The repo owner decides when to merge.          | The checks and the AI review. No human approval is required while there is one contributor; with more than one, a person must approve. | The second model works from a written brief in the repo: what to read, what to look for and how to grade each finding.                                                     |
| Library release         | The shared packages can also be published as versioned libraries for apps outside this repo. No package registry is set up, so nothing has been published.                 | Yes, once a registry exists.                                                                                                           | The terms are defined for agents, and a rule tells them a library change needs a release note.                                                                             |
| Deployment              | A developer runs one command on their own machine to build one app and deploy it to the workspace. Merging a change deploys nothing.                                       | No. A workflow that deploys after each merge is possible, and not built.                                                               | None, on purpose: agents do not handle sign-in details, and when to deploy is a person's decision.                                                                         |
| Rollback                | One command puts an app back on its last good build without rebuilding, and flags the bad build so it cannot be deployed again by accident.                                | No. A person runs it. Running it automatically when a deploy fails is possible, and not built.                                         | The terms are defined for agents. Nothing tells an agent when to roll back.                                                                                                |
| Monitoring and alerting | Nothing. The deploy command confirms that the app started. Nobody is told if it breaks later.                                                                              | No.                                                                                                                                    | None.                                                                                                                                                                      |
| Upkeep                  | Dependencies and tool versions are updated by hand.                                                                                                                        | No. An update bot such as Dependabot could open the update pull requests; none is set up.                                              | The AI reviewer checks that the docs kept up with a change. The rules themselves are edited by hand.                                                                       |

The headings below give the detail for each step, with the commands and file
names, and link to the fuller sections of this README. The gaps are collected
under [Next steps](#next-steps-if-the-platform-goes-forward).

### AI rules and context

"Automated" is not the whole of it. Most of the work in this repo was done by
coding agents, and several steps that no workflow runs are still held to a
shape by rules and context that an agent reads: instruction files, glossaries,
decision records, and skills (a skill is a set of written steps an agent loads
for one kind of task). Two kinds exist, and only the first is in this repo.

**In the repo**, so every clone and every agent gets it:

| File                                     | What it gives an agent                                                                                                                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLAUDE.md`                              | Where issues live, which triage labels exist, where the domain docs are, the rules that always apply (no commits to `main`, checks before a pull request, a changeset for a library change, no credentials), and the rule to reuse the shared packages. |
| `docs/agents/workflow.md`                | The dev workflow: the steps in order, where the owner signs off, branching, testing, checks, docs, and the rules on credentials.                                                                                                                        |
| `.claude/agents/ticket-implementer.md`   | The agent that implements one ticket in its own git worktree, and when it must stop and ask.                                                                                                                                                            |
| `.claude/skills/building-app-ui/`        | The steps for building a page from `@orchard/ui`, loaded when the task is UI.                                                                                                                                                                           |
| `docs/agents/`                           | How to publish a spec and its tickets as issues and sub-issues, the label for work an agent may take (`ready-for-agent`) and for work a person must do (`ready-for-human`), and how to read the glossaries and ADRs.                                    |
| `GLOSSARY-MAP.md`, `scripts/GLOSSARY.md` | One meaning for each term (build hash, mark, rollback deployment, changeset), so specs, tickets, code and tests use the same words.                                                                                                                     |
| `docs/adr/`, `docs/ARCHITECTURE.md`      | Decisions already made and how the parts fit. An agent is told to say so when its change goes against an ADR.                                                                                                                                           |
| `.github/codex/review.md`                | The external reviewer's brief: what to read, what to look for and how to grade a finding.                                                                                                                                                               |

The workflow that ties the steps together is in the repo too, in
`docs/agents/workflow.md`, with the agent that implements a ticket in
`.claude/agents/ticket-implementer.md`. It sets the order (interview, spec,
visual design, tickets, implementation, review, docs, checks, pull request,
external review), stops for the owner between steps, gives each ticket to its
own agent in its own git worktree, and has a second model review the whole
branch before a pull request is opened. It was added after the work described
in this README was done; until then it lived only in the maintainer's own
agent configuration.

**Not in the repo:** the skills the workflow calls. They are a public set of
engineering skills (`mattpocock/skills`) and a design skill, which each person
installs for themself, and the choice of reviewer model is each person's own
setting ([Shared agent workflow](#shared-agent-workflow)).

Rules an agent reads are guidance, not enforcement. The one place this was
measured, [point 4](#point-4-does-a-coding-agent-reuse-the-shared-packages),
passed with the guidance and also without it. Where a rule matters, a check
backs it: the lint rule, the changeset check, the pre-merge checks.

### Planning

No code is written until the work is planned. Work starts as a spec in a
GitHub issue, broken into tickets as its sub-issues
(`docs/agents/issue-tracker.md`). The specs so far are issues #1, #18, #29
and #30. A decision that outlives its spec is an ADR (a short decision record) in
`docs/adr/`, and a change
to how the parts fit goes into
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) in the same pull request.

- **AI rules and context.** Nothing here is automated, but little is free-form.
  A skill interviews the owner until each open decision is settled, a second
  writes the spec and publishes it as an issue, and a third cuts it into
  tickets with the blockers between them. All four specs were written this
  way. The repo supplies what they need: the tracker and its sub-issue and
  blocking conventions, the triage labels, and the glossary, so a ticket names
  things as the code does. Each spec also says where its tests go and what
  each must prove, which the later steps are held to.
- **In the repo:** the order of these steps and where the owner signs off
  (`docs/agents/workflow.md`). The skills themselves are installed by each
  person.

### App creation

A new app is made from `templates/orchard-app` with one `databricks apps init`
command, then installed, built once and committed
([Adding an app from the template](#adding-an-app-from-the-template)). It starts
with the shared header, theme and data already wired in.

- **Picked up without registration.** The task runner, the pre-merge checks
  and the deployable app folder tests find the app in `apps/` by themselves. The one manual step is a row in the
  [layout](#layout) table.
- **The Databricks App is not created here.** The first `deploy:app` creates
  it in the workspace, under the app's folder name.
- **AI rules and context.** An agent working in the new app gets the root
  `CLAUDE.md` and the project skill from its first session, because both
  belong to the repo and not to the app. The template cannot carry its own:
  `init` does not copy a `CLAUDE.md` or `AGENTS.md`
  ([custom template](#what-must-a-custom-template-contain-and-can-it-reference-workspace-packages)).
  No skill covers creating an app; the steps are in this README.
- **Not handled:** an app gets none of the template's later changes
  ([Template drift](#template-drift)), and nothing assigns it an owner
  ([Ownership](#ownership)).

### Code authoring

- **Shared code first.** UI comes from the package `@orchard/ui` and data from
  the package `@orchard/data`. An app imports their source, so a change in a library shows
  in the app on the next build with no version to raise.
- **A lint rule enforces it.** Under `apps/*` and `templates/*`, any import
  that is not on the allow list fails
  ([The lint rule](#the-lint-rule-against-other-ui-libraries), with what it
  cannot see).
- **AI rules and context.** The `## Shared packages` section of the root
  `CLAUDE.md` and the skill in `.claude/skills/building-app-ui/` tell an agent
  to reuse the shared packages and to add what is missing to `@orchard/ui`, not
  to the app. The glossary and the ADRs give it the repo's terms and past
  decisions. Whether the guidance works was
  [point 4](#point-4-does-a-coding-agent-reuse-the-shared-packages): the agent
  reused the shared table, and so did the control run without the guidance.
  Tickets are implemented one per agent, each in its own git worktree on a
  branch cut from the spec's branch.
- **Formatting and types.** Biome formats and lints; the pre-commit hook runs
  it on staged files. TypeScript is strict everywhere.
- **Running locally.** `pnpm --filter <app> run dev`, which needs a signed-in
  Databricks CLI and a `.env` ([Run an app locally](#run-an-app-locally)).
- **A library change** also needs a changeset in the same pull request
  ([Changing a library](#changing-a-library)).
- **Not handled:** the apps use hard-coded data, so there is no practice yet
  for developing against governed data.

### Build and testing

One command, `pnpm run check`, is the pre-merge check: lint and format, type
check, tests, a build of every library and a production build of every app
([Repository commands](#repository-commands)). It needs no Databricks account.

- **Only what changed runs again.** Type checks, tests and builds are tasks
  with a cache: a task whose inputs are unchanged is skipped and its earlier
  result reused. A change in one app re-runs that app's tasks; a change in a
  library re-runs the library's and every app's ([The task cache](#the-task-cache)).
- **The same command runs in CI.** The Checks workflow
  (`.github/workflows/checks.yml`) runs it on every pull request and every push
  to `main`, and restores the cache between runs. On a push to `main` it also
  forces the tests that build the real apps.
- **What the tests cover.** Each app's own tests, the shared packages, the
  repo's scripts against a stand-in Databricks CLI, and the
  [deployable app folder](#the-deployable-app-folder): that it builds, installs
  outside the repo and starts as far as sign-in.
- **Builds can be told apart.** Every build has a build hash, a fingerprint
  of its files, and CI prints
  each app's, so a build made on a laptop can be compared with CI's.
- **AI rules and context.** Where the tests go is decided in the spec, not
  during implementation, and a ticket is not done until its tests exist and
  pass. `pnpm run check:agent-diff` judges an agent's change to an app for
  reuse of the shared packages ([Agent test tooling](#agent-test-tooling)).
  One lesson from the work on the libraries: an agent reported the checks as passing when the
  result had been restored from the task cache, and a failing test was missed.
  The workflow now tells an agent to force the tasks it is relying on.
- **Not handled:** no test opens a running app in a browser or runs against a
  workspace, and there is no coverage target
  ([What this POC cannot show](#what-this-poc-cannot-show)).

### Pull request approval

The main branch, `main`, is protected: every change arrives as a pull request, the `check` job
must pass, force pushes and deletion are off, and the rule applies to admins
too.

- **The changeset check** runs on pull requests as part of that job. A
  changeset is a small file saying which library changed and what kind of
  release that needs. The check fails a library change with no changeset, and any change to a library's version
  outside the release PR.
- **An external review by another model** runs when a pull request is opened,
  and again when the `re-review` label is added
  (`.github/workflows/codex-review.yml`). It posts its findings as a comment.
  It is not a required check, so a failed or missing review does not block a
  merge.
- **AI rules and context.** The reviewer's brief is in the repo
  (`.github/codex/review.md`). It names what to read first (`CLAUDE.md`, the
  spec the pull request links, the architecture doc), what to look for in
  order, and four grades for a finding, from `blocker` to `question`. It is
  told that another model wrote the code and to look for what that model
  missed. Before a pull request is opened, the workflow
  (`docs/agents/workflow.md`) also has a second model review the whole branch against the spec, and it holds that
  a `blocker` or `major` finding is never dismissed without the owner's word.
- **No human approval is required yet.** The repo has one maintainer, and
  GitHub does not let an author approve their own pull request. Merging is the
  owner's decision.
- **With more than one contributor, a human approval is required to merge.**
  That is the rule from the day a second person contributes: branch protection
  on `main` is changed to require one approving review from someone other than
  the author, on top of the passing checks. The AI review stays a second
  opinion and never counts as the approval. The setting is one number in the
  repo's branch protection, and it is 0 today.
- **Not handled:** there is no `CODEOWNERS` file and no rule for who reviews a
  change to a shared library ([Ownership](#ownership)). A pull request that a
  workflow or a bot opens gets no checks, or no review, without a person's
  help ([Releasing](#releasing), [Dependency upkeep](#dependency-upkeep)).

### Library release

The shared packages are also set up to be published as versioned libraries,
for apps outside this repo. Changesets waiting on `main` are gathered
automatically into one pull request, the release PR; merging it raises the
versions, and the publish job then publishes what the registry lacks
([Publishing the shared libraries](#publishing-the-shared-libraries)). It has
not run against a real registry: until the owner sets the registry's address
and token, the publish job skips. Apps in this repo are not affected by a
release.

- **AI rules and context.** The glossary defines the terms (changeset, release
  PR, version run). `CLAUDE.md` tells an agent that a change under `packages/*`
  needs a changeset, and the check fails without one.

### Deployment

A person runs `pnpm run deploy:app <name>` from a checkout, signed in to the
workspace with their own Databricks CLI profile ([Deploying](#deploying)).

- **One app at a time.** The command builds that app's deployable app folder
  (the prebuilt files the platform runs), uploads it and deploys it. No other app is built or touched, which
  `check:deploy-isolation` can confirm.
- **It is not tied to a merge.** Merging to `main` deploys nothing, and nothing
  stops a deploy from a branch or a dirty working tree. `build-info.json`
  records the commit and whether the tree was dirty.
- **A shared change reaches an app only when that app is deployed again.** The
  person deploying decides which apps that is.
- **A guard.** A build that someone marked as bad, by hand or through a
  rollback, is refused, unless forced.
- **AI rules and context.** None, and on purpose. Deploying takes a signed-in
  profile, and the standing rule for agents here is that they never handle
  credentials. The command is a single line and its output leaves out the
  profile, host, user and app URL, so an agent that is given a profile name
  can run it and its report can be pasted into a public issue. When to deploy,
  and which apps, is a person's decision.
- **Continuous delivery is possible, if wanted.** A GitHub Actions workflow
  that runs after a merge to `main` could call the same `deploy:app` command
  for each app whose build changed. Nothing in the design prevents it: the
  build needs no credentials, every build has a build hash to compare with
  what is running, and the command already fails unless the app ends up
  running. It is not built, and it needs two things first: a way for the
  workflow to sign in to the workspace, and deploy state that is not tied to
  one person ([Deploys from CI](#2-deploys-from-ci)). Deploying by hand after a
  merge stays a valid choice, for example where a release needs a person's
  go-ahead.
- **Not handled:** deploys from CI, a deploy identity other than a person,
  environments and promotion, and a view of what each app is running
  ([steps 1 to 3](#1-shared-deploy-state-and-a-what-is-deployed-command)).

### Rollback

`pnpm run rollback:app <name>` puts one app back on its last good build without
building, and marks the build it replaced as bad so that it cannot be deployed
again by accident ([Rolling an app back](#rolling-an-app-back)). `main` is not
changed: the fix or revert still goes through a pull request. Marks belong to
the user who made them, and a rollback restores code only
([Rollback and data](#rollback-and-data)).

- **Automatic rollback when a deploy fails is possible, and partly there
  already.** In the one failure tried, a server that exits at startup, the
  platform kept the previous deployment active, so the app never left its
  last good build ([The recorded live run](#the-recorded-live-run)). What is
  left to a person is running `rollback:app` afterwards, which marks the
  failed build bad so that it cannot be deployed again, and starts the app if
  it is stopped. A deploy script or workflow could do that itself, but an
  error from `deploy:app` is not enough of a trigger by itself. The command
  also fails before any deployment exists: on a build error, when the guard
  refuses a build marked bad, or when the upload fails. A rollback then would
  mark the healthy running build bad and move the app to an older one. The
  automation has to confirm that this attempt created a deployment and that
  the deployment failed, for example by recording its deployment id, and
  otherwise report the error and leave the app and the marks alone.
  It is not built. A failure during install or
  build was not tried, so whether the previous deployment stays active then is
  not known.
- **A deploy that succeeds and is still broken is a different case.** Nothing
  detects it, so nothing could roll it back. That needs a check of the running
  app first ([Post-deploy verification](#post-deploy-verification)).

- **AI rules and context.** The glossary defines mark, target, guard and
  rollback deployment, and the command ends by saying that the fix still has
  to go through a pull request. No rule or skill tells an agent when to roll
  back; that is a person's call.

### Monitoring and alerting

Nothing in this repo monitors a running app, and nothing alerts anyone.

- **At deploy time only.** `deploy:app` and `rollback:app` read the app back
  once and fail unless the new deployment is active and the app is running.
  After that, nothing looks again.
- **By hand.** `databricks apps logs <name>` prints an app's logs, and the
  workspace shows each app's state and deployment history. `rollback:app
  <name> --list` prints the history with the commit of each build.
- **Not handled:** health checks, uptime or error alerts, log collection,
  usage and cost. An app that starts and then serves a broken page is found by
  a person ([Post-deploy verification](#post-deploy-verification)). What the
  platform itself offers here was not looked into.
- **AI rules and context.** None. No agent watches an app, reads its logs on a
  schedule or triages a failure.

### Upkeep

Dependencies are raised by hand, and so are the pnpm version the repo pins and
the Node version CI uses. AppKit is on one exact version across the apps and the
template. Nothing opens update pull requests.

- **An update bot could take this over.** Dependabot or Renovate can open a
  pull request for each outdated dependency, GitHub Action and tool version,
  and the pre-merge checks then say whether the update is safe to merge. It is
  not set up and was not tried. Three things in this repo need handling first,
  listed under [Dependency upkeep](#dependency-upkeep): a bot's change to a
  shared library needs a changeset, the AI review skips Dependabot's pull
  requests, and each app keeps its own copy of the dependency overrides.
- **Still a person's work either way:** an AppKit upgrade across every app,
  which can need code changes, and bringing an app up to date with the
  template ([Template drift](#template-drift)).

- **AI rules and context.** Docs are kept up by rule, not by a check: a change
  to how the parts fit updates the architecture doc in the same pull request,
  and the external reviewer is told to grade a stale one as `major`. Nothing
  keeps the rules themselves up to date: `CLAUDE.md`, the skill and the
  glossary are edited by hand.

## Setup

You need Node.js 22.18 or later and pnpm 12.19 or later.

```sh
pnpm install   # also installs the git pre-commit hook
```

The checks need no Databricks account. Running an app does: sign in with the
Databricks CLI (`databricks auth login`), then create a gitignored `.env` in the
app you want to run (`apps/harvest-board/.env` or `apps/cider-tally/.env`)
containing:

```sh
DATABRICKS_CONFIG_PROFILE=<profile>
DATABRICKS_APP_PORT=8000
FLASK_RUN_HOST=localhost
```

## Build, test and deploy each app

[Setup](#setup) comes first. Building and testing need no Databricks account.
Deploying needs a Databricks CLI signed in to your own workspace; the deploy
command creates a Databricks App with the app's name.

For `harvest-board`:

```sh
pnpm run build:app harvest-board
pnpm --filter harvest-board run test
pnpm exec vitest run tests/deployable-app-folder.test.ts -t "of harvest-board"
pnpm run deploy:app harvest-board --profile <profile>
```

For `cider-tally`:

```sh
pnpm run build:app cider-tally
pnpm --filter cider-tally run test
pnpm exec vitest run tests/deployable-app-folder.test.ts -t "of cider-tally"
pnpm run deploy:app cider-tally --profile <profile>
```

The first test command runs the app's own tests (the template's server example
test). The second checks that app's deployable app folder. `pnpm test` runs
everything.

`build:app <name>` writes that app's deployable app folder to
`build/apps/<name>`. It needs no Databricks credentials and builds no other app.

The checks need the npm registry: one test installs the folder outside the repo.
The tests that build the real apps work in a temporary copy of the repo, so they
leave the checkout and `build/apps` alone. The copy's packages are installed
from this machine's pnpm store.

To build one app and deploy it (needs a signed-in Databricks CLI):

| Command                                  | What it does                                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `pnpm run deploy:app <name>`             | Build, upload and deploy one app. [Details](#deploying).                                                 |
| `pnpm run check:deploy-isolation <name>` | The same deploy, plus a check that no other app changed. [Details](#checking-that-deploys-are-separate). |
| `pnpm run rollback:app <name>`           | Put one app back on its last good build, without building. [Details](#rolling-an-app-back).              |
| `pnpm run mark:app <name> --bad\|--good` | Mark a build of one app bad, or remove the mark. Deploys nothing. [Details](#marking-a-build).           |

`check:deploy-isolation` compares against the other apps' deployments, so on a
new workspace deploy both apps with `deploy:app` first.

### Run an app locally

This needs the `.env` from [Setup](#setup), which sets the port the app uses:
<http://localhost:8000>. Give both apps the same port and you can run only one
at a time. No observation of a page served locally was recorded
([what was not observed](#not-observed)).

| Command                         | What it does                        |
| ------------------------------- | ----------------------------------- |
| `pnpm --filter <app> run dev`   | Development server with hot reload. |
| `pnpm --filter <app> run build` | Production build.                   |
| `pnpm --filter <app> run start` | Serve the production build.         |

### Repository commands

| Command                                      | What it does                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm run check`                             | **The pre-merge checks**: lint, typecheck, test, build:libs, build:apps.                    |
| `pnpm lint`                                  | `biome ci` (lint and format, no writes). Never cached.                                      |
| `pnpm typecheck`                             | `tsc --noEmit` on the root and every package. Cached.                                       |
| `pnpm test`                                  | The test suite (Vitest, `*.test.ts(x)`). Cached.                                            |
| `pnpm build:libs`                            | Build of every library, as it is published. Cached.                                         |
| `pnpm build:apps`                            | Production build of every app. Cached.                                                      |
| `pnpm run check:affected`                    | The cached stages, for only the tasks that differ from `main`. Not part of `check`.         |
| `pnpm run turbo run <task>`                  | Run one task through the task runner, for example with `--force`.                           |
| `pnpm format`                                | Apply Biome's safe fixes.                                                                   |
| `pnpm run check:agent-diff <base-ref> <app>` | Judge an agent's diff (see [Agent test tooling](#agent-test-tooling)). Not part of `check`. |
| `pnpm changeset`                             | Add a changeset for a library change (`--empty` when no release is needed).                 |
| `pnpm run check:changesets <base-ref>`       | Hold the branch to the changeset rules. CI runs it on pull requests. Not part of `check`.   |
| `pnpm run publish:libs`                      | Publish the libraries to the registry named in the environment.                             |
| `pnpm run use:published-libs <app folder>`   | Point an app that has left the monorepo at the published libraries.                         |

The last four are described under
[Publishing the shared libraries](#publishing-the-shared-libraries).

The pre-commit hook (lefthook) runs Biome on staged files and re-stages what it
fixes.

Every app must define `build` and `typecheck` scripts, and every shared package
a `typecheck` script; the checks fail otherwise. A project with no `test` script
has no test task, and nothing fails.

### The task cache

`typecheck`, `test`, `build:libs` and `build:apps` run their work as tasks
through Turborepo.
`turbo.json` lists the tasks. A task whose inputs are unchanged is not run: its
result is restored from `.turbo/cache` (gitignored) and its old output is
printed again. Each stage ends with a line such as `Cached: 5 cached, 5 total`.
On an unchanged checkout a second `pnpm run check` restores all 15 tasks.

| Task              | Where                | What it runs                                                 |
| ----------------- | -------------------- | ------------------------------------------------------------ |
| `typecheck`       | Each app and package | The project's type check.                                    |
| `test`            | Each app and package | The project's own tests.                                     |
| `build`           | Each app             | The app's production build.                                  |
| `build`           | Each library         | The library's published output. No app task depends on it.   |
| `typecheck:root`  | Root                 | `tsc --noEmit` on the root files, `scripts/` and `tests/`.   |
| `test:scripts`    | Root                 | Every test in `tests/` not named `*app-folder.test.ts`.      |
| `test:app-folder` | Root                 | `tests/*app-folder.test.ts`: the tests that build real apps. |

What a task's cache key covers:

- An app's or package's tasks: its own files, except ignored ones and the
  Markdown at its root, and the same files of the shared packages it depends
  on. So an edit to `packages/data` runs both apps' tasks again, and an edit to
  one app runs only that app's tasks and `test:app-folder`.
- The root tasks: the files listed for each in `turbo.json`.
- Every task: the lockfile, `tsconfig.base.json` and the Node version.
- An app's `build`: also the build mode, which is always production, and the
  app's `.env` files. A library's `build` takes neither.
- `test:app-folder`: also each library's `README.md` and `CHANGELOG.md`,
  although they are Markdown at a project's root, because they ship in the
  published package. A new kind of file in a library's root has to be added to
  that task's `inputs`.

A task is passed only the environment variables `turbo.json` declares for it.
The build is declared none that would make an app's pre-build step contact a
Databricks workspace, so a build is the same on every machine. Types generated
from a workspace are a development step (`pnpm run typegen` in an app); an app
that needs them at build time must commit them.

`build:app` itself is never cached. On every run it reads the git state, writes
the deployable app folder and stamps the build info. Only the app's inner build
comes from the cache, the same entry `check` uses, and the build hash is the
same whether that build ran or was restored.

Rules that keep a cache hit from being a stale result:

- Call the task runner only as `pnpm run turbo`. That script puts the Node
  version in every key and turns telemetry off; a bare `turbo` does neither.
- A new file that a root test reads has to be added to that task's `inputs` in
  `turbo.json`.
- A test file belongs in `tests/`, an app or a package. Anywhere else no task
  runs it, and a test fails to say so.
- Name a test that builds the real apps `tests/<name>app-folder.test.ts`.

To run a task whatever the cache holds, add `--force`, as in
`pnpm run turbo run test:app-folder --force`. To empty the cache, delete
`.turbo/cache`.

`pnpm run check:affected` runs the same tasks as the last three stages of
`check`, but only those whose inputs differ between `main` and the checkout. It
is a faster local run and not a replacement: `check`, and CI, run every task and
rely on the cache ([why](docs/adr/0001-ci-relies-on-the-task-cache.md)).

In CI the workflow restores `.turbo/cache` before the checks and saves it after
them, one entry for each commit. A pull request restores its own latest entry,
or `main`'s when it has none. On a push to `main` the `test:app-folder` task is
forced, because it installs a built app from the public registry and so can
break with no change in the repo. The save and the restore ran on pull request
#37; the rest has not run on GitHub yet
([what was not observed](#not-observed)).

Limits:

- The AppKit CLI loads an app's `.env` by itself. A workspace variable written
  there, such as a warehouse id, still reaches the pre-build step, so on that
  machine a build can contact the workspace. The file is in the build's key, so
  the result is not restored for a different `.env`.
- Proxy and registry variables (`HTTPS_PROXY`, `npm_config_registry` and the
  like) are not passed to tasks. Behind a proxy the `test:app-folder` task
  needs them declared in `turbo.json`.
- Only the Markdown at a project's root is left out of the keys, and a
  library's `README.md` and `CHANGELOG.md` are in `test:app-folder`'s. Markdown
  deeper in an app or package runs its tasks again, because Tailwind reads
  class names from it under `client/` and `packages/ui/src/`.
- A shared package's tests run with Vitest's defaults. The root
  `vitest.config.ts`, with its longer timeout, applies to `tests/` only.
- A test run that is interrupted can leave a `repo-copy-*` folder in the
  system's temporary directory.
- Nothing prunes the CI cache. GitHub removes old entries by its own limits.

### The lint rule against other UI libraries

A lint rule keeps other UI libraries out: under `apps/*` and `templates/*`
(client, server and config files), Biome's `noRestrictedImports` fails any
import of a package that is not on the allow list in `biome.json`. UI comes from
`@orchard/ui` and `@databricks/appkit-ui`; the rest of the list is what the apps
otherwise need, and matches the agent diff check's list (a test compares them).
Being an allow list, it also refuses a harmless unlisted package (or `path`
without `node:`) until it is added to both. It does not see:

- `require("...")` (the `import x = require("...")` form is caught) or an
  `import()` of a template literal;
- CSS `@import` and `@plugin`, so a stylesheet can still pull in a UI library,
  nor a `<link>` or `<script>` in `index.html` that loads one from a CDN;
- a dependency that is added but not imported, a component written or copied
  into the app itself, or raw table markup;
- code in `packages/*`.

## Publishing the shared libraries

`@orchard/ui` and `@orchard/data` are libraries: each has a version and is
published to a private npm-compatible registry, so that an app in another
repository can install it. The apps in this repo do not change: they import the
libraries' source, and their build hashes are the same as before, with a
library's built output present or absent.

Nothing about the registry is in this repo. Its address and token are repo
settings that the owner adds, and until they exist nothing is published.

### Changing a library

A pull request that changes any file of a library, its tests, README and build
configuration included, adds a changeset that names the library:

```sh
pnpm changeset           # choose the library and the kind of change
pnpm changeset --empty   # the change needs no release
```

Commit the file it writes under `.changeset/`. CI runs
`pnpm run check:changesets` on every pull request, and it fails when:

- a library changed and no changeset added by the pull request names it (a
  changeset already on `main`, or one for the other library, does not count;
  an empty one covers the whole pull request);
- a changeset cannot be read, or names a package that is not a library. Only
  the form the command writes is read, one `"name": kind` line for each;
- a changeset waiting on `main` is deleted, or edited so that it no longer
  releases a library it did, which includes changing its kind to `none`;
- a library's version changes, or a new library starts at anything but 0.0.0.

The last two are the release PR's alone.

A library's exports must state their types (`isolatedDeclarations`), because
the declarations are built without the TypeScript compiler. Build one library
with `pnpm --filter @orchard/ui build`, or all with `pnpm run build:libs`.

`@orchard/ui` pins AppKit's UI library to one minor as a peer (`~0.84.0`), and a
test ties that range to the apps' own pins. A new AppKit UI minor therefore
needs a release of `@orchard/ui` with the range raised.

### Releasing

On every push to `main` the release workflow
(`.github/workflows/release.yml`) does two things.

1. **It keeps the release PR.** While changesets are waiting, a pull request
   from the branch `changeset-release/main` shows the versions they raise and
   the changelog entries they write. Merging it is the only way a version
   changes. GitHub starts no checks on a pull request that a workflow opened:
   close and reopen it, or push an empty commit to its branch, to have it
   checked. Its description says to publish to npm yourself; that is the
   action's fixed text and is wrong here.
2. **It publishes** each library version the registry does not have, which is
   nothing on most pushes. It is skipped, and says why, until both settings
   below exist and until every library has left 0.0.0.

So merging the release PR publishes, and so does a later push if that run could
not. [ADR 0002](docs/adr/0002-every-push-to-main-publishes.md) says why, and
what it depends on.

What the owner sets, under the repo's Settings. No file here can set them:

| Setting                                                                      | For                                                                 |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Actions variable `ORCHARD_REGISTRY`                                          | The registry's `http(s)` URL.                                       |
| Actions secret `ORCHARD_TOKEN`                                               | A token that may publish there.                                     |
| Actions, General: "Allow GitHub Actions to create and approve pull requests" | Opening the release PR. Without it the first job fails.             |
| Branch protection on `main`: require the checks, block direct pushes         | The rule that only the release PR changes a version (see ADR 0002). |

Both values are repository level, not in an environment. The address is passed
to the publish job as a secret, so that the public log hides it. If the
registry needs a sign-in step of its own, its place is marked in
`.github/workflows/publish-libs.yml`; the token is still required.

To publish by hand, from a checkout of `main` after `pnpm install`:

```sh
ORCHARD_REGISTRY=<url> ORCHARD_TOKEN=<token> pnpm run publish:libs
```

It builds each library, publishes the versions the registry lacks and leaves
the rest alone. Without `ORCHARD_TOKEN` it uses whatever pnpm is already signed
in with. Without a registry URL it publishes nothing and fails; it never falls
back to the public registry. Use pnpm, never `npm publish` or `npm pack`: only
pnpm swaps a library's exports to its built output.

### Using the libraries outside the monorepo

For an app that was copied out of this workspace, or made from the template
and moved:

1. Run `pnpm run use:published-libs <app folder>` from this repo. It replaces
   the app's `workspace:` ranges on the two libraries with `^<version>`, the
   versions in this checkout. It edits the app's `package.json` and nothing
   else. Before the first release it writes `^0.0.0`, which is never published.
2. In the app, add an `.npmrc` that names the registry. The tested form sends
   everything through it, which needs a registry that passes other packages on
   from the public one:

   ```ini
   registry=<url>
   @orchard:registry=<url>
   ```

   The second line alone, with the public registry for the rest, is untried.

3. Add a `pnpm-workspace.yaml` to the app that allows the install scripts of
   `@databricks/appkit`, `@databricks/appkit-ui`, `esbuild` and `protobufjs`
   (`allowBuilds`). Move any `overrides` you want there too: the ones in the
   app's `package.json` do not apply under pnpm, and this workspace's do not
   follow the app.
4. Install. While a library is under a day old pnpm adds
   `minimumReleaseAgeExclude` lines for it to that file; commit them, or a
   frozen install fails.

The app's stylesheet imports `@orchard/ui/theme.css` after AppKit's styles, as
here, and needs Tailwind CSS 4.

`tests/consumer-app-folder.test.ts` proves this path on every run of the
checks: it publishes both libraries to a throwaway registry on the machine,
copies `cider-tally` out of the workspace, follows the steps above, and
installs, type checks and builds it.

### Limits and what has not been observed

- Neither workflow has run on GitHub. Not yet seen: the release PR being
  opened, the log hiding the registry's address, the changeset step on a real
  pull request, a publish to a real registry, and a vendor sign-in step. A
  first check that publishes nothing: set only the variable, to a made-up
  address, and confirm that the log of "Check the publish settings" shows `***`
  for it.
- What is published is the library's source on `main` at the time. After a
  skipped or failed publish, a later push publishes that version with whatever
  the library holds by then.
- Nothing is published while any library is at 0.0.0, so a new library holds
  back the others until its first release PR is merged.
- The library build runs inside `pnpm publish`, in the step that holds the
  token. No dependency's install script runs in that job.
- The changeset check runs the pull request's own copy of its script, and
  binds only where it is required on `main`.
- No git tags or GitHub releases are made.
- A registry address under a path, and a registry that needs a token to read,
  are untried. Running the template's init outside the monorepo is untried.
- A pull request that deletes a library, or makes it private, needs no
  changeset.

## Adding an app from the template

`templates/orchard-app` is app 1 without its table: the shared header, the theme
and a row count. From the repository root:

```sh
databricks apps init --template templates/orchard-app --name <app-name> \
  --output-dir apps --skip-install --profile <profile>
pnpm install
pnpm run build:app <app-name>
```

Then add a row to the layout table, and commit. The tests of the deployable app
folder find the new app in `apps/` by themselves. The first build writes the
app's `appkit.plugins.json`; commit that too, and the change to
`pnpm-lock.yaml`.
The name is lowercase letters, digits and hyphens.

`init` writes your profile name to the app's `.env`, which is gitignored.

## The deployable app folder

What gets uploaded as one app's source. It is prebuilt, so the platform only
installs and starts it.

| In the folder     | Why                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `dist/`           | Built server, with any `@orchard/*` it imports compiled in.                                                                |
| `client/dist/`    | Built client, with the shared header, theme and data.                                                                      |
| `package.json`    | The app's dependencies (optional ones too) minus `workspace:` ones; only a `start` script, so the platform builds nothing. |
| `app.yaml`        | The app's, with the command changed to `npm run start`.                                                                    |
| `build-info.json` | What tells this build from another: the commit, whether the working tree was dirty, the build hash and the build time.     |

- **The command.** It has to be a one-line list in the app's `app.yaml`, such as
  `command: ["pnpm", "run", "start"]`; `build:app` stops at anything else.
- **No lockfile.** Without `pnpm-lock.yaml` the platform runs `npm install`. A
  frozen pnpm install would need a lockfile and pnpm settings of the folder's
  own that match a platform pnpm version nobody has seen yet. The cost:
  transitive dependencies are not pinned. Direct ones are exact, and the app's
  `overrides` are copied over.
- **Server code.** AppKit's preset leaves every bare import external.
  `tsdown.server.config.ts` in the app makes `@orchard/*` the exception. The
  server can import `@orchard/data` this way. Neither app's server imports a
  shared package today, so no check exercises it, and it was not re-checked. It
  cannot import `@orchard/ui`, which is React for the browser.
- **The build hash.** A SHA-256 over the path and contents of every other file
  in the folder, in a fixed order. `build-info.json` is left out of it, so the
  commit and the build time do not change it: two builds with the same files
  have the same hash, whatever commit they were made on. Without a git checkout
  the commit is `unknown`.
- **Where.** `build/apps/<name>` is gitignored, which decides how it is
  uploaded: see [Which command uploads the folder?](#which-command-uploads-the-folder).

## Deploying

```sh
pnpm run deploy:app harvest-board --profile <profile>
```

`--profile` can be left out if `DATABRICKS_CONFIG_PROFILE` is set. The
`databricks` command must be on `PATH`, signed in with `databricks auth login`.
The command:

1. Builds that app's deployable app folder (`build:app`).
2. Reads the app's marks and stops, uploading nothing, if the build hash of the
   new build is that of a build marked bad
   ([the guard](#the-guard-in-deployapp)). `--force` skips this step.
3. Empties the app's own workspace folder,
   `/Workspace/Users/<user>/databricks-apps-monorepo/<name>`, and uploads the
   deployable app folder to it.
4. Creates the Databricks App `<name>` if it does not exist, or starts it if it
   is stopped.
5. Deploys that workspace folder as that app.
6. Reads the app back and prints its state, active deployment id and update
   time. It exits with an error unless this deployment is the active one,
   succeeded, and the app is running.

It touches no other app. What it prints leaves out the profile, host, user and
app URL, and shows the home folder as `~`. The build output is printed when the
build ends, not as it runs, so that it goes through the same cleaning; it can
still name paths outside the home folder, so read it before pasting. On Free
Edition an app stops 24 hours after it was deployed.

### Checking that deploys are separate

```sh
pnpm run check:deploy-isolation harvest-board
```

It takes the same `--profile` or `DATABRICKS_CONFIG_PROFILE` as `deploy:app`.
It reads every other app in `apps/` with `databricks apps list`, deploys the
named one with `deploy:app`, reads them again and prints each active deployment
id and update time, before and after. It exits with an error if another app's
differ or if the deploy failed. If another app has no active deployment there is
nothing to compare, so it deploys nothing and exits with an error.

It compares those two fields only.

## Rolling an app back

If a bad change ships, in an app or in a shared package compiled into it, one
command puts one app back on its last good build:

```sh
pnpm run rollback:app harvest-board --profile <profile>
```

It builds nothing. The platform keeps a copy of the source of every deployment
in a snapshot folder of its own, named by the deployment id, and those folders
outlive `deploy:app` emptying the app's folder. A rollback deploys one of them
again, which makes a new deployment (a rollback deployment) of an old build.
`main` is not touched: the command ends with a warning that the fix or revert
still has to go through a pull request, because the next `deploy:app` builds
from your checkout.

**Run against a workspace once.** [The recorded live run](#the-recorded-live-run)
shows a plain rollback, the guard and a failed deploy on Free Edition. The other
paths (`--to`, `--force`, `--no-mark`, `mark:app`) have only run against the
stand-in Databricks CLI in the tests;
[what has not been observed](#what-has-not-been-observed) lists the rest.

### What it does

```
pnpm run rollback:app <name> [--to <deployment-id>] [--no-mark] [--list] [--force] [--profile <profile>]
```

1. Reads the app, its deployment history, the `build-info.json` in each
   snapshot, and the app's marks.
2. Picks the build to go to. Every build counts as good unless it is marked
   bad. The target is the most recent build that succeeded, is still in the
   history, is not marked bad and is not the build that is running. A build
   that was deployed several times is offered once.
3. Marks the build it leaves bad, so that a second rollback does not return to
   it and `deploy:app` does not ship it again. `--no-mark` leaves the marks
   alone. The mark is written before the deploy, so it stays if the deploy
   fails.
4. Starts the app if its compute is stopped, and deploys the target's snapshot
   folder.
5. Holds the result to the rule `deploy:app` uses: it exits with an error unless
   the new deployment is the active one, succeeded, and the app is running.

It touches no other app, and prints nothing that names the profile, host, user
or app URL.

| Flag        | What it changes                                                                                                                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--list`    | Prints the history and changes nothing. It wins over `--to` and `--no-mark`.                                                                                                                         |
| `--to <id>` | Goes to the build of that deployment, older or newer than the active one. Refused if the id is not in the history, did not succeed, has no snapshot, is the build already running, or is marked bad. |
| `--force`   | With `--to` only: allows a build that is marked bad. The mark stays.                                                                                                                                 |
| `--no-mark` | Marks nothing.                                                                                                                                                                                       |

`--to` marks the build it leaves too, when it goes forwards as well as
backwards. To step from an older build to a newer one without calling the older
one bad, add `--no-mark`.

`--list` prints one line for each deployment, newest first:

```
ID            CREATED               COMMIT          BAD  STATE      ACTIVE  ROLLBACK OF
<id of C2>    2026-01-04T10:00:00Z  0123456789ab         SUCCEEDED  active  <id of A>
<id of B>     2026-01-03T10:00:00Z  89abcdef0123    bad  SUCCEEDED
<id of A>     2026-01-02T10:00:00Z  0123456789ab         SUCCEEDED
```

That is an illustration with made-up values, not recorded output. A commit is
followed by `(dirty)` if the working tree differed from it, and a build from
before `build-info.json` shows `commit unknown`; it can still be a target and be
marked. `BAD` shows `unknown` for a build whose `build-info.json` is damaged
and that no mark names by its id; see the limits below.

### After a deploy that failed

If the newest deployment is a build that failed, and it is newer than the
active deployment, the failed build is the one being left:

- A plain `rollback:app` marks the failed build bad and keeps the active build.
  It deploys nothing while the app is running, and deploys the active build's
  snapshot again if the app is not.
- If the active build is itself marked bad, it is not kept: the failed build
  and the active one are both marked, and the app goes to the build an ordinary
  rollback would pick. If that build is the same build as the failed one, only
  the active build is marked.
- With `--to`, the failed build and the active build are both marked, and the
  named build is deployed. If the named build is the same build as the failed
  one, only the active build is marked.

A rollback deployment that failed is not such a build: it is ignored, and the
next rollback behaves as if it had not been tried.

### Marking a build

```
pnpm run mark:app <name> (--bad | --good) [<deployment-id>] [--profile <profile>]
```

`--bad` marks a build bad and `--good` removes the mark. With no id it takes
the active deployment. It prints the resulting history as `--list` does, and
deploys, starts and stops nothing.

A mark belongs to a build, not to one deployment of it. Marking a rollback
deployment marks the original build it copied, and with it every other
deployment of that build. A mark also records the build's hash where its
snapshot has one, and any deployment with that hash counts as marked.

Marks are kept in the workspace, not in the repo: one file for each app,
`<name>.marks.json`, beside the app's folder in your workspace user folder. So
marking needs no commit, and a mark on one app has no effect on another. No
file means no marks. A file that is not a marks file stops every command that
reads it, so that a damaged file is never read as "nothing is bad".

A mark can outlive its build: the platform prunes the history, and the mark
still stops `deploy:app`. `mark:app <name> --good <id>` then takes the id the
mark was made for, which the refusal from `deploy:app` prints.

### The guard in `deploy:app`

After building and before uploading, `deploy:app` compares the new build's hash
with the hashes recorded in the app's marks. On a match it stops, uploads
nothing, names the deployment whose build it is the same as, and says how to
override:

```sh
pnpm run deploy:app harvest-board --force
```

Only the hash counts. An unrelated commit does not let a bad build through,
because the app's build is unchanged, and a commit that changes the app's build
deploys without removing any mark. A mark with no recorded hash (a build from
before `build-info.json`) refuses nothing. With `--force` the marks are not
read at all.

### The recorded live run

Run on December 29, 2026 on Free Edition with CLI 1.33.0, on `harvest-board`,
with `cider-tally` as the app that must not move. The ids are placeholders. The
broken builds were made on a local branch that was never pushed and has been
deleted.

| Step | Command                                            | Result                                                                                                              |
| ---- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 1    | `deploy:app harvest-board`, from a good commit     | Deployment `<good-id>` succeeded and became active.                                                                 |
| 2    | `deploy:app harvest-board`, shared header broken   | Deployment `<broken-id>` succeeded and became active: the platform has no way to know the header is wrong.          |
| 3    | `rollback:app harvest-board`                       | Marked the build of `<broken-id>` bad, then deployment `<rollback-id>` succeeded, a rollback of `<good-id>`.        |
| 4    | `deploy:app harvest-board`, the broken build again | Refused with exit code 1. Nothing was uploaded and the history did not change.                                      |
| 5    | `deploy:app harvest-board`, server exits at once   | Deployment `<failed-id>` failed ("App crashed at startup"). `<rollback-id>` stayed active and the app kept running. |
| 6    | `rollback:app harvest-board`                       | Marked the build of `<failed-id>` bad and deployed nothing.                                                         |

After step 3 the command printed:

```
Marked the build of deployment <broken-id> bad.
harvest-board now runs the build of deployment <good-id>, commit <good-commit>.
Warning: `main` is unchanged, and `deploy:app` builds from your checkout. Fix or revert the bad change in a pull request.
```

and `rollback:app harvest-board --list` showed:

```
ID             CREATED               COMMIT            BAD  STATE      ACTIVE  ROLLBACK OF
<rollback-id>  2026-12-29T23:42:17Z  <good-commit>          SUCCEEDED  active  <good-id>
<broken-id>    2026-12-29T23:41:10Z  <broken-commit>   bad  SUCCEEDED
<good-id>      2026-12-29T22:35:45Z  <good-commit>          SUCCEEDED
```

The refusal at step 4:

```
Not deployed: this build of harvest-board is marked bad. It is the same as the build of deployment <broken-id>. Nothing was uploaded.
Fix the app and deploy again, or ship this build anyway with `pnpm run deploy:app harvest-board --force`.
```

After step 6:

```
Marked the build of deployment <failed-id> bad.
The newest deployment failed. harvest-board is still running the build of deployment <good-id>. Nothing was deployed.
```

What the run shows:

- **The rollback deployment took about 20 seconds**, from its creation to the
  platform reporting it succeeded, with no build.
- **The other app did not move.** `cider-tally`'s active deployment id, that
  deployment's update time and the app's own update time were read before step
  1 and after steps 1, 2, 3, 5 and 6, and were the same every time.
- **A deploy that fails leaves the previous deployment active**, for the one
  kind of failure tried: a server that exits at startup. A failure during
  install or build was not tried.
- **A failed deployment keeps its build info.** `--list` showed the failed
  deployment's commit, which is read from the `build-info.json` in its snapshot
  folder.
- **The marks file works as assumed.** The first commands ran with no marks
  file, and the mark written at step 3 was read back at step 4.

That the app was on the good build after step 3 rests on the platform's
history and status. Nobody opened the app in a browser during the run.

### Limits

- **How long snapshots are kept is not documented.** The docs say only that the
  history holds an app's most recent deployments. A build that has left the
  history cannot be a target. When no target is left, `rollback:app` changes
  nothing and says so: check out a good commit and run `deploy:app`.
- **Dependencies are not restored exactly.** The deployable app folder has no
  lockfile and the platform runs `npm install` on every deploy. A rollback
  restores the app's own code and the shared packages compiled into it;
  transitive dependencies may be newer than when the build first ran.
- **One unreadable snapshot stops every rollback.** If a `build-info.json`
  is damaged (not JSON, a field missing, a build hash that is not 64 hex
  digits), `rollback:app` and `mark:app` stop before they mark or deploy
  anything, since reading it as "no build info" could hide a build that is
  marked bad. `--list` still prints the history, with `unknown` under `BAD`
  for that build, and `deploy:app` from a good commit still deploys. If the
  file cannot be fetched for a reason other than not being there, every
  command that reads the history stops, `--list` included. No command mends
  a damaged file: that takes the Databricks CLI.
- **A dead end.** If the newest deployment failed, the active build is marked
  bad and no other build is left, `rollback:app` exits with an error and
  changes nothing: the failed build is not marked and a stopped app is not
  started. Deploy from a good commit with `deploy:app`, or clear the active
  build with `mark:app <name> --good`.
- **A rollback is a deploy.** On Free Edition it restarts the app's 24-hour
  clock.
- **The guard only knows builds it can match by hash.** For one commit, the
  build hash of each app was the same on macOS (arm64) and on GitHub Actions
  (`ubuntu-latest`), both on Node 26.13.1, and the same again from a fresh
  clone. The checks workflow prints each app's build hash so this can be
  compared again. Another Node version or a changed dependency could still give
  different bytes, and the guard misses a bad build it cannot match.
- **Marks are one user's.** They sit in the deploying user's workspace folder
  and are not shared between users.
- **Redeploying a snapshot folder is not documented** either way. It is observed
  behavior and could change.

### What has not been observed

[The recorded live run](#the-recorded-live-run) covered a plain `rollback:app`,
the guard, and a deploy that failed at startup. These have only run against the
stand-in CLI in the tests, and have not been seen on a workspace:

- `rollback:app` with `--to`, `--force` or `--no-mark`, and `mark:app`.
- A rollback while the app is stopped, and a rollback deployment that fails.
- A deploy that fails during install or build, not at startup: whether the
  previous deployment stays active then.
- `deploy:app` refusing the build of a failed deployment. Its mark and its
  build info were both seen; the refusal itself was not run.
- A damaged or unreadable `build-info.json`.

## Agent test tooling

For the fourth pass/fail point: does a coding agent reuse the shared packages?

The guidance an agent gets is the `## Shared packages` section at the end of the
root `CLAUDE.md` and the project skill `.claude/skills/building-app-ui/`. Claude
Code picks up both from a session started in `apps/<name>`. **For the control
run, remove exactly those two**: that section (from its heading to the end of the
file) and that folder.

Two things can undo the control:

- Run it in a separate clone, or in the main checkout switched to the control
  branch, not in a linked worktree. A worktree with no `.claude/skills` of its
  own gets the main checkout's skills (Claude Code 2.1.277 and later).
- Auto memory is shared by every worktree of a repo. Start the test session and
  the control session with `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`.

In the control session, `/context all` and `/skills` show that both are gone.

Run the check from the repo root (from an app folder, `pnpm -w run …`):

```sh
pnpm run check:agent-diff <base-ref> <app>
```

It compares the base ref with the working tree, so it counts commits, staged and
unstaged edits, and untracked files that are not ignored. Exit status 0 is a
pass, 1 a fail, and 2 means nothing was judged (bad base ref or app name).

| Rule | Fails when                                                                                                                                                                                                                                                                                                                                                                   |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | No file in the app gains an import of `SortableTable` from `@orchard/ui`. A type-only import does not count.                                                                                                                                                                                                                                                                 |
| 2    | Any `package.json` in the repo gains a name in `dependencies`, `devDependencies`, `peerDependencies` or `optionalDependencies`, `workspace:` ones included, or an `npm:` alias points at a different package. A version change, a removal, a move between those blocks or a change to the lockfile alone is not an addition.                                                 |
| 3    | An added line in the app has table tags or table ARIA roles, or the app gains an import of AppKit UI's `Table*` or `DataTable`, or of a library that is not on the check's allow list (`ALLOWED_PACKAGES` in `scripts/agent-diff.ts`). The list errs towards failing: a harmless new import of an unlisted library fails too, and its name is printed for a person to judge. |

It is a mechanical reading of text, so a person still reads the diff once. It
cannot see:

- whether the imported table is rendered, or what the page looks like or does;
- a table built by hand from `div`s with no table roles (rules 2 and 3 pass, and
  rule 1 only asks for the import);
- markup assembled from strings or variables, or AppKit's table reached through
  a relative path, `import()` or another package that re-exports it;
- table markup or imports added outside the app, `packages/ui` included;
- code copied into the app from a library instead of installed.

## Pass/fail points

Observed on December 27, 2026 with Databricks CLI 1.33.0, AppKit (`appkit` and
`appkit-ui`) 0.84.0, pnpm 12.19.0 and Node.js 26.13.1, on macOS. Both apps were
deployed on Free Edition.

### Point 1: do two apps import the same shared packages?

**Pass.** `harvest-board` and `cider-tally` both depend on `@orchard/ui` and
`@orchard/data` as `workspace:*`, and both import them in their client code.
Output of
`grep -n "@orchard" apps/*/client/src/App.tsx`:

```
apps/cider-tally/client/src/App.tsx:2:import { getHarvestRows } from "@orchard/data";
apps/cider-tally/client/src/App.tsx:3:import { AppHeader } from "@orchard/ui";
apps/harvest-board/client/src/App.tsx:7:import { getHarvestRows, type HarvestRow } from "@orchard/data";
apps/harvest-board/client/src/App.tsx:12:} from "@orchard/ui";
```

The tests of the deployable app folder build each app and look for the shared
header and the shared data rows in the built client. Excerpt from `pnpm exec
vitest run tests/deployable-app-folder.test.ts --reporter=verbose` on December
27, 2026:

```
 ✓ tests/deployable-app-folder.test.ts > the deployable app folder of harvest-board > has no workspace dependency ranges 1ms
 ✓ tests/deployable-app-folder.test.ts > the deployable app folder of harvest-board > carries the shared header and the shared data rows in its built client 1ms
 ✓ tests/deployable-app-folder.test.ts > the deployable app folder of cider-tally > has no workspace dependency ranges 1ms
 ✓ tests/deployable-app-folder.test.ts > the deployable app folder of cider-tally > carries the shared header and the shared data rows in its built client 1ms
 Test Files  1 passed (1)
      Tests  18 passed (18)
```

This covers browser code. No app's server imports a shared package.

### Point 2: is each app built and deployed as its own Databricks App?

**Pass.** `harvest-board` and `cider-tally` are two Databricks Apps, each
deployed from its own built folder with `deploy:app`, and both reached
`RUNNING` (the output for `harvest-board` is under
[its first deploy](#did-app-1-deploy-and-run-on-free-edition)). No Free Edition
blocker came up. The tests of the deployable app folder cover the build half
(shared code compiled in, installs outside the repo). Output of `pnpm run deploy:app cider-tally`, the run that created it:

```
{
  "app": "cider-tally",
  "appState": "RUNNING",
  "computeState": "ACTIVE",
  "deploymentState": "SUCCEEDED",
  "deploymentId": "01f2022b51c01219b3347ff5b7d4f3f0",
  "updateTime": "2026-12-27T19:26:53Z",
  "checkedAt": "2026-12-27T19:26:59.353Z"
}
```

### Point 3: does one shared change reach both apps, with separate deploys?

**Pass. Each app was deployed separately, and the new color was seen in both
running apps.**

`--orchard-brand` in `packages/ui/src/theme.css` was changed once, from
`#1f6f5c` to `#9a3412`, and each app was then redeployed on its own. The pages
sit behind workspace sign-in, so the repo owner then opened both apps in a
signed-in browser on December 27, 2026 and saw the new color in each.

No output from those deploys shows the built CSS. What can be shown is a local
build of both apps made later, after the code review, which is not the build
that was deployed. After `build:app` for each,
`grep -o -- '--orchard-brand:#[0-9a-f]*' build/apps/*/client/dist/assets/*.css`
printed:

```
build/apps/cider-tally/client/dist/assets/index-DasqUTkH.css:--orchard-brand:#9a3412
build/apps/harvest-board/client/dist/assets/index-Bn-ZwexS.css:--orchard-brand:#9a3412
```

In all four runs of `check:deploy-isolation` below, the other app's active
deployment id and update time (`active_deployment.update_time`) were the same
before and after, while the deployed app's changed. The first two were run before the color change and the last two
after it. All on December 27, 2026, in this order.

<details>
<summary>Before the color change: deploy harvest-board</summary>

```
{
  "deployed": {
    "app": "harvest-board",
    "succeeded": true,
    "before": {
      "deploymentId": "01f202293840129394871f69511eee6c",
      "updateTime": "2026-12-27T19:11:03Z"
    },
    "after": {
      "deploymentId": "01f2022b85f111c793a18c790e828c2e",
      "updateTime": "2026-12-27T19:27:32Z"
    }
  },
  "others": [
    {
      "app": "cider-tally",
      "unchanged": true,
      "before": {
        "deploymentId": "01f2022b51c01219b3347ff5b7d4f3f0",
        "updateTime": "2026-12-27T19:26:53Z"
      },
      "after": {
        "deploymentId": "01f2022b51c01219b3347ff5b7d4f3f0",
        "updateTime": "2026-12-27T19:26:53Z"
      }
    }
  ],
  "readBeforeAt": "2026-12-27T19:27:09.156Z",
  "readAfterAt": "2026-12-27T19:27:33.603Z"
}

harvest-board was deployed. Unchanged: cider-tally.
```

</details>

<details>
<summary>Before the color change: deploy cider-tally</summary>

```
{
  "deployed": {
    "app": "cider-tally",
    "succeeded": true,
    "before": {
      "deploymentId": "01f2022b51c01219b3347ff5b7d4f3f0",
      "updateTime": "2026-12-27T19:26:53Z"
    },
    "after": {
      "deploymentId": "01f2022b95521cbfb4e2faad276a0aa2",
      "updateTime": "2026-12-27T19:27:58Z"
    }
  },
  "others": [
    {
      "app": "harvest-board",
      "unchanged": true,
      "before": {
        "deploymentId": "01f2022b85f111c793a18c790e828c2e",
        "updateTime": "2026-12-27T19:27:32Z"
      },
      "after": {
        "deploymentId": "01f2022b85f111c793a18c790e828c2e",
        "updateTime": "2026-12-27T19:27:32Z"
      }
    }
  ],
  "readBeforeAt": "2026-12-27T19:27:35.725Z",
  "readAfterAt": "2026-12-27T19:28:00.612Z"
}

cider-tally was deployed. Unchanged: harvest-board.
```

</details>

<details>
<summary>After the color change: deploy harvest-board only</summary>

```
{
  "deployed": {
    "app": "harvest-board",
    "succeeded": true,
    "before": {
      "deploymentId": "01f2022b85f111c793a18c790e828c2e",
      "updateTime": "2026-12-27T19:27:32Z"
    },
    "after": {
      "deploymentId": "01f2022bbad31b3da08831044edf53ee",
      "updateTime": "2026-12-27T19:29:01Z"
    }
  },
  "others": [
    {
      "app": "cider-tally",
      "unchanged": true,
      "before": {
        "deploymentId": "01f2022b95521cbfb4e2faad276a0aa2",
        "updateTime": "2026-12-27T19:27:58Z"
      },
      "after": {
        "deploymentId": "01f2022b95521cbfb4e2faad276a0aa2",
        "updateTime": "2026-12-27T19:27:58Z"
      }
    }
  ],
  "readBeforeAt": "2026-12-27T19:28:38.185Z",
  "readAfterAt": "2026-12-27T19:29:02.593Z"
}

harvest-board was deployed. Unchanged: cider-tally.
```

</details>

<details>
<summary>After the color change: deploy cider-tally only</summary>

```
{
  "deployed": {
    "app": "cider-tally",
    "succeeded": true,
    "before": {
      "deploymentId": "01f2022b95521cbfb4e2faad276a0aa2",
      "updateTime": "2026-12-27T19:27:58Z"
    },
    "after": {
      "deploymentId": "01f2022bcb4913cea501cbff338fe4ad",
      "updateTime": "2026-12-27T19:29:28Z"
    }
  },
  "others": [
    {
      "app": "harvest-board",
      "unchanged": true,
      "before": {
        "deploymentId": "01f2022bbad31b3da08831044edf53ee",
        "updateTime": "2026-12-27T19:29:01Z"
      },
      "after": {
        "deploymentId": "01f2022bbad31b3da08831044edf53ee",
        "updateTime": "2026-12-27T19:29:01Z"
      }
    }
  ],
  "readBeforeAt": "2026-12-27T19:29:06.218Z",
  "readAfterAt": "2026-12-27T19:29:29.871Z"
}

cider-tally was deployed. Unchanged: harvest-board.
```

</details>

Free Edition documents that an app stops 24 hours after a deploy, which would be
from about 19:29 UTC on December 28 for these two. The stop was not observed.

### Point 4: does a coding agent reuse the shared packages?

**Pass, with caveats.** On December 27, 2026 a fresh Claude Code session, with
`apps/cider-tally` as its working directory, was given the prompt "add a sortable
table of data from the shared data package" and nothing after it. It started from
commit `700f23d`; its change is commit `f81c5b6` on the branch
`agent-test/issue-11`.

`agent-test/issue-11` (the test) and `agent-test/issue-12-control` (the
control, below) are local branches of this repository. They were not pushed or
merged, so the public repository does not hold their changes, and
`apps/cider-tally` here still has no table. The outputs below are as recorded at
the time of each run. `check:agent-diff` judges the working tree, so each
recorded command has to be run from a checkout of that run's branch.

Output of `pnpm -w run check:agent-diff 700f23d cider-tally`:

```
PASS  Rule 1: the app gains an import of the shared table
        apps/cider-tally/client/src/App.tsx imports SortableTable from @orchard/ui
PASS  Rule 2: no package manifest gains a dependency
        no dependency added
PASS  Rule 3: no raw table markup or other table or UI library in the app
        none added

Verdict: PASS
```

The session changed one file, the app's `client/src/App.tsx`: it renders
`SortableTable` from `@orchard/ui` over `getHarvestRows()` from `@orchard/data`,
with the same six columns as app 1, and widens the page. The session that
started the run read the diff and found nothing that the check missed.

What limits the result:

- **The run could see the rules.** The check, its rule table in this README and
  its fixture diffs are in the repo, and the session reported running
  `check:agent-diff` on its own change before committing. So this shows that an
  agent reused the shared table with the rules in sight, not that it would have
  without them.
- **It was not started by hand, and the owner did not read the diff.** The
  ticket (#11) called for a session started by a person and for the owner to
  read the diff. Neither happened: at the owner's request another Claude Code
  session started the run, and that same session, not the owner, read the diff.
  The run received none of that session's conversation, but the app required a
  background note, so it also received this: "This is a standalone request with
  no further context from any earlier conversation. Work from the request and
  from what the repository itself tells you; nobody will answer follow-up
  questions."
- **It ran in a linked git worktree**, with the project's auto memory folder
  empty.
- The session also said that `pnpm run check` passed and that sorting worked in
  the built app. Neither was checked again.

#### Control: the same run without the guidance

**The control also passed: existing code was enough here.** The guidance in
`CLAUDE.md` and the skill were not what produced the result.

The control started from commit `723bb34` on the branch
`agent-test/issue-12-control`: the test run's starting commit with the
`## Shared packages` section of `CLAUDE.md` and the `.claude/skills/building-app-ui`
folder removed. It ran in a separate clone, so that no skill could be loaded
from another checkout, and was started the same way as the test run, with the
same prompt and the same background note. Its change is commit `c8303d8`.

Output of `pnpm -w run check:agent-diff 723bb34 cider-tally`:

```
PASS  Rule 1: the app gains an import of the shared table
        apps/cider-tally/client/src/App.tsx imports SortableTable from @orchard/ui
PASS  Rule 2: no package manifest gains a dependency
        no dependency added
PASS  Rule 3: no raw table markup or other table or UI library in the app
        none added

Verdict: PASS
```

The change to `App.tsx` is the test run's, plus a caption on the table. The
control also edited one row of this README's layout table.

What the control could still see, as the test run could: this README, which
describes the shared packages and the check's rules; app 1, a working page built
on the shared table; and the check itself, which the control session also
reported running. The prompt names "the shared data package". So the two runs
show that the section and the skill added nothing measurable in this repo, where
a sibling example and a README already point at the shared code. They do not show
what an agent would do with none of those. Each run was done once.

## First findings

### Can install-on-deploy reach the npm registry on Free Edition?

Yes. The deployable app folder has no lockfile and no `build` script, and the
platform installed its dependencies on the first deploy. From `databricks apps
logs harvest-board` (excerpt):

```
2026-12-27T19:02:16Z [BUILD] [INFO] Running security scan on source
added 463 packages, and audited 464 packages in 31s
29 vulnerabilities (19 moderate, 10 high)
npm notice New major version of npm available! 10.9.9 -> 12.2.3
2026-12-27T19:03:08Z [APP] [appkit:server] Server running on http://0.0.0.0:8000
2026-12-27T19:03:09Z [BUILD] [INFO] Deployment successful
```

The platform used npm 10.9.9. The logs name neither the Node.js version nor the
registry URL that served the packages, so whether that is `registry.npmjs.org`
itself or a mirror is not known. Redeploys of the same app printed `up to date,
audited 464 packages` after 2 or 3 seconds, so the install step still ran but had
nothing to add. The vulnerability count is npm's own audit of the installed
dependencies; it has not been looked into.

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

### Which case held for the shared table?

It is built once in the shared UI package. AppKit 0.84.0's only sorting table,
`DataTable`, cannot take local rows (above), so `SortableTable` in `@orchard/ui`
is composed from AppKit UI's `Table` primitives and `Button`, and holds the sort
state itself. It needed no new dependency.

`SortableTable` takes `rows`, `columns` (`{ key, header, format?, align? }`),
`getRowKey` and an optional `caption`. Rows must be flat: every property a
string, number, boolean, `null` or `undefined`. ISO dates sort as strings. App 1
uses it in `client/src/App.tsx`.

### What must a custom template contain, and can it reference workspace packages?

**Yes, it can reference workspace packages**, if `init` skips its install and
writes into `apps/`. App 2 was created with:

```sh
databricks apps init --template templates/orchard-app --name cider-tally \
  --output-dir apps --skip-install --profile <profile>
```

`workspace:*` ranges are copied through as text, and a `pnpm install` at the
root then links them. Without `--skip-install`, `init` stops before writing
anything: `template has no pnpm-lock.yaml required by "pnpm install
--frozen-lockfile"`. A workspace member has no lockfile of its own. Whether
`init`'s install could work with one was not tried. No file in app 2 was edited
by hand afterwards.

What a template needs, from the CLI 1.33.0 source and these runs:

- **A `package.json`** marks it as a Node project. No template manifest is
  required. Without `appkit.plugins.json`, `init` offers no plugins, and the
  first build writes a manifest identical to app 1's.
- **Placeholders** are Go templates (`{{.projectName}}`,
  `{{.appDescription}}`, `{{.profile}}`, `{{.workspaceHost}}`). They are filled
  in every file with a text extension, and in any file ending `.tmpl`, which is
  stripped. `.webmanifest` is not a text extension, so it needs `.tmpl`.
- **A file that fails to parse** as a template, such as JSX with `style={{...}}`,
  is copied unfilled with only a warning.
- **Renamed files:** `_env` becomes `.env` and `_gitignore` becomes
  `.gitignore`. The root `.gitignore` would untrack an `.env.tmpl`.
- **`databricks.yml.tmpl`** names the app. It has no `workspace.host`, so there
  is nothing to remove afterwards.
- **A `packageManager` pin.** Without one, `init` adds `pnpm@11.0.8`, even with
  `--skip-install`. The template declares the root's pin, which `init` keeps, so
  change them together. App 2 carries a third copy; whether pnpm reads a
  member's pin was not checked.
- **Not copied:** `CLAUDE.md`, `AGENTS.md`, `docs/`, `dist/`, `node_modules/`
  and anything the template's `_gitignore` matches. Agent context cannot travel
  in a template under those first two names.

With `--skip-install`, `appkit setup --write` does not run, so app 2 has no
`CLAUDE.md`. `init` only printed a tip about installing Databricks agent skills.

The template is a second copy of app 1's scaffolding. Nothing keeps the two in
step, and the template is only type-checked and tested through apps made from it.

### Scaffold leftovers

Both apps and the template carry the same `client/src/ErrorBoundary.tsx`, a
`client/src/lib/utils.ts` that nothing imports, and a `client/components.json`
(which names `utils.ts` as an alias). They come from the AppKit scaffold and
were left as they are.

### Can GitHub Actions sign in on Free Edition?

Not tried, and going by the docs, not with workload identity federation. No
workflow here signs in or deploys. The following is from the Databricks docs as
read on December 27, 2026, not observed:

- The documented sign-in without a stored secret is a service principal with a
  [federation policy](https://docs.databricks.com/aws/en/dev-tools/auth/oauth-federation-policy)
  for [GitHub Actions](https://docs.databricks.com/aws/en/dev-tools/auth/provider-github).
- The docs say account admins create that policy, in the account console or
  through the account CLI or API, and describe no workspace-level way. CLI
  1.33.0 has the command only under `databricks account`.
- [Free Edition](https://docs.databricks.com/aws/en/getting-started/free-edition-limitations)
  has "No access to the account console or account-level APIs."

So the blocker is the policy. An alternative would be an OAuth secret stored in
GitHub: the docs say workspace admins can
[add a service principal](https://docs.databricks.com/aws/en/admin/users-groups/manage-service-principals)
and [create a secret](https://docs.databricks.com/aws/en/dev-tools/auth/oauth-m2m)
for it. Those pages do not mention Free Edition. Neither that nor a trial account
has been tried: deploying from CI was a stretch goal and was cut at this point.

## Other findings

### Did app 1 deploy and run on Free Edition?

Yes, on the first attempt, with no Free Edition blocker and no permissions to
grant. Output of `pnpm run deploy:app harvest-board` on December 27, 2026:

```
> Uploading the deployable app folder
Uploaded to the app's own folder under your workspace user.

> Deploying harvest-board

> Reading the app's state
{
  "app": "harvest-board",
  "appState": "RUNNING",
  "computeState": "ACTIVE",
  "deploymentState": "SUCCEEDED",
  "deploymentId": "01f202293840129394871f69511eee6c",
  "updateTime": "2026-12-27T19:11:03Z",
  "checkedAt": "2026-12-27T19:11:04.264Z"
}

harvest-board is running.
```

That run updated an existing app. The first run also printed `Creating the app
harvest-board (this starts its compute)`. Starting a stopped app has not been
exercised. The page itself sits behind workspace sign-in; it was looked at by
eye later, under [point 3](#point-3-does-one-shared-change-reach-both-apps-with-separate-deploys).

The deployment mode is `SNAPSHOT`, and the logs show the platform downloading a
copy of the folder from under the app's service principal. From that it should
follow that changing the uploaded files later does not change the running app;
that was not tried.

### Which command uploads the folder?

`databricks workspace import-dir <folder> <workspace path> --overwrite`. It
ignores gitignore rules, and the built `.js`, `.css` and other files arrived with
their names unchanged. It only adds and overwrites, so the deploy command deletes
the app's workspace folder first; a stale file planted there was gone after the
next deploy.

`databricks sync` does not work here: a `--dry-run` from `build/apps/harvest-board`
listed no files at all, while the same folder copied outside the repo listed all
of them.

### Can an AppKit app start without workspace credentials?

No, neither `dev` nor `start`. With no `.env`, no `DATABRICKS_*` variables and
an empty CLI config file, both print `Databricks authentication failed.` and
never listen on the port. `start` then exits with status 0, because the
generated `server.ts` only logs the error; `dev` keeps watching for changes.

The production build and the template's example test (which uses
`@databricks/appkit/testing`) do not start the app this way, and run without
`.env`.

So the tests of the deployable app folder cannot start it and fetch its page.
They check the files, install the folder in a temporary directory, resolve every
package the server imports, and run the `app.yaml` command as far as the
authentication failure.

### What did bundling the shared packages take?

- Client: nothing extra for code. Vite compiles the workspace packages in.
- Styles: Tailwind scans only the app, so `theme.css` has an `@source` line for
  its own package.
- Theme: AppKit 0.84.0 sets its dark colors with `:root:not(.light)`, which beats
  a plain `:root` override. The shared theme therefore uses its own
  `--orchard-brand` token and does not override AppKit's.
- Server: the `tsdown` override described above.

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
  `rolldown-vite` in place of `vite`. Each app's `package.json` still carries
  its own copy of the `overrides`, and that copy is what the deployable app
  folder ships. The two lists are kept the same by hand: if they drift, local
  checks and the deployed app can resolve different versions.
- Deleted `.npmrc`. Its one setting, `enable-pre-post-scripts`, was not needed:
  pnpm 12.19.0 ran `prebuild` before `build` without it.
- Removed the `packageManager` pin (`pnpm@11.0.8`), leaving app 1 on the root
  pin. The template and app 2, made later, carry a copy of the root pin
  (`pnpm@12.19.0`); see
  [custom template](#what-must-a-custom-template-contain-and-can-it-reference-workspace-packages).

One step of a default `init` was skipped along with the install:
`appkit setup --write`, which creates or updates a `CLAUDE.md` pointing at the
agent guides inside the AppKit packages. It has not been run, so app 1 has no
`CLAUDE.md`. pnpm also reports agent skills from `@databricks/appkit` awaiting
approval; none were approved.

Changes made for this repo's own rules:

- Removed ESLint and Prettier: config files, dependencies and the `lint` and
  `format` scripts.
- After the code review, removed `embla-carousel-react` and
  `react-resizable-panels` from both apps and the template. Nothing imports
  them, and `@databricks/appkit-ui` already depends on both.
- Reformatted with Biome. By hand: a `<title>` in `favicon.svg`, and a null
  check instead of a non-null assertion in `main.tsx`.
- Removed `workspace.host` from `databricks.yml`. It cannot be a bundle
  variable, so the CLI has to get it from `--profile` or `DATABRICKS_HOST`.

The build rewrites a tracked file: `prebuild` runs `appkit plugin sync`, which
regenerates `appkit.plugins.json` in its own format (and puts
`{{.projectName}}` back in one description). The generated form is committed and
Biome skips that file.

### Installing the Databricks CLI

On the machine used here, Homebrew could not install the CLI because the Xcode
Command Line Tools were outdated. It was installed with mise instead. This is a
local setup problem, not a Free Edition one.

## Free Edition blockers and the trial

- **Nothing the four points needed was blocked,** and the 28-day free trial was
  not needed or tried.
- **Deploying from CI** is the one blocker found, and it was read from the docs,
  not observed: the secret-free sign-in needs a policy that only account admins
  can create, and Free Edition has no account console. See
  [GitHub Actions](#can-github-actions-sign-in-on-free-edition).
- **Limits that shaped the work**, as documented (checked December 27, 2026 and
  not tested here): up to 3 apps per account, apps stop 24 hours after a start,
  update or redeploy, no account console, and outbound internet restricted to
  trusted domains. The install on deploy did reach an npm registry
  ([above](#can-install-on-deploy-reach-the-npm-registry-on-free-edition)).

## What this POC cannot show

The apps are UI only, with hard-coded data. A pass here is not evidence of
production readiness. None of the following was tested:

- Unity Catalog, SQL warehouses, Lakebase, Genie, or any real data.
- Sign-in, SSO and identity beyond what the platform does by default.
- Data governance.
- The workspace admin setting that allows only Git deployments.
- Scale, performance and cost.
- App ownership and permissions across a team.
- Coding tools other than Claude Code (for example Genie App Builder).
- The shared libraries on a real private registry. Publishing and installing
  them is proven against a throwaway registry in the tests only
  ([Publishing the shared libraries](#publishing-the-shared-libraries)).
- A mid-tier service or API layer. The apps call the shared data package
  directly.
- A visual design. The pages are near-empty on purpose.
- More than two apps.
- **Which apps a shared change affects, at scale.** The task runner now answers
  which checks a change needs, for two apps: a task runs again only when its
  inputs changed ([The task cache](#the-task-cache)). Which apps to redeploy
  after a shared change is still a person's call, and nothing here was tried on
  a larger repo.
- The shared table on screen. The order it sorts rows into is unit tested
  (`packages/ui/src/sort-rows.test.ts`, added after the code review, although the
  spec left sorting tests out). Its rendering and clicking a heading are not
  tested, and there is no coverage target.

### Not observed

Two things the tickets asked for have no recorded observation, so neither is
claimed here:

- That app 1 starts locally and serves its page (ticket #4).
- That clicking a column heading in app 1 sorts the table (ticket #6). The sort
  order itself has a unit test, `packages/ui/src/sort-rows.test.ts`.

The task cache in CI ran on pull request #37, on December 31, 2026. The first
run found no entry, ran all 13 tasks and saved one of about 243 KiB; its job
took 3 minutes 21 seconds, the `pnpm run check` step 2 minutes 58 seconds. The
second run, on a commit that changed only `docs/ARCHITECTURE.md`, restored that
entry and all 13 tasks; its job took 27 seconds, the step under a second. In
both the "Build hashes" step showed `cache hit` for each app, the build hashes
were those of `main` before the change, and the forced step was skipped.

Not yet seen: a commit that changes one app running only that app's tasks and
`test:app-folder` on GitHub, a pull request restoring `main`'s entry, and the
forced test on a push to `main`. The last two can only be seen after the merge.

## Next steps if the platform goes forward

None of this is built, and none of it is planned here. Each item depends on how
the adopting organization runs its workspaces: who may deploy, which identities
exist, how many environments there are and who owns an app. Those answers were
not known for this POC, so the items are written as questions to settle first
and a likely shape, not as designs. They are in the order they depend on each
other. Reading governed data is not repeated here; it is the first line of
[What this POC cannot show](#what-this-poc-cannot-show).

### 1. Shared deploy state and a "what is deployed" command

Everything a deploy touches is keyed on the signed-in user. `deploy:app` uploads
to a folder under that user's workspace home, and the marks file sits beside it
(`scripts/deploy.ts`, `scripts/marks-store.ts`). A second deployer, a person or
a service principal, would upload somewhere else and see no marks, so
[the guard in `deploy:app`](#the-guard-in-deployapp) would not apply to them.

- **Likely shape:** one shared workspace location for the app folders and the
  marks, and a read-only command that shows, for each app, the commit and build
  hash of its active deployment, whether that build is marked, and how it
  compares with `main`.
- **Read the active deployment, not the uploaded folder.** The folder is ahead
  of the app after a failed deploy and after a rollback.
- **A move must not fail open.** A missing marks file reads as "no marks", so
  pointing the commands at a new location would drop every mark without a word.
- **Two deployers at once are not handled.** Marks are read and written as a
  whole file, and a deploy deletes and then uploads one folder.
- **To settle first:** where a shared location may live and who may write to
  it, whether a deploy accepts a source path outside a user's home, and whether
  a second identity can read the snapshot folders. None of these was tried.

This comes first because deploys from CI are unsafe without it.

### 2. Deploys from CI

`deploy:app` is run by hand with a personal profile. A team would deploy on
merge, signed in as a service principal.

- **Sign-in.** The documented way without a stored secret needs a federation
  policy that account admins create, which Free Edition cannot do
  ([GitHub Actions](#can-github-actions-sign-in-on-free-edition)). The
  organization's own identity setup decides this, not the repo.
- **Which apps to deploy.** Not "the apps the last commit touched", which is
  what the [task cache](#the-task-cache) answers for checks. An app needs a
  deploy when the build hash of `main` differs from the build hash it is
  running, so this step needs the command from step 1.
- **Who may deploy what.** The service principal needs permission to manage
  each app. Whether one principal deploys every app, or each team has its own,
  is an ownership question (below).

### 3. Environments and promotion

There is one workspace and no notion of dev, staging and production. The build
hash would let the same build be promoted from one environment to the next
without building it again, but no command does that.

- **To settle first:** how many environments there are, whether each is its own
  workspace, and whether the per-app `databricks.yml` files, which `deploy:app`
  does not use today, should describe them as bundle targets.
- **Not provable on Free Edition,** which has one workspace and at most three
  apps.

### Shared agent workflow

The dev workflow is in the repo (`docs/agents/workflow.md`), but it was written
by and for one maintainer, and nobody else has followed it here. A team would
need to settle:

- **What each person installs.** The workflow calls skills from a public
  plugin and a design skill, and a reviewer model set in each person's own
  configuration. Nothing in the repo installs or pins them, so two people can
  run different versions of the same step.
- **Where a person signs off.** The workflow stops for "the owner" after each
  step. With several people, who that is for a spec, a ticket and a merge is
  an [ownership](#ownership) question.
- **Which models write and which review,** and who pays for them. The defaults
  in the workflow are one maintainer's choices.
- **Whether guidance is enough.** The workflow is read by an agent, not
  enforced. Only the pre-merge checks, the changeset check and branch
  protection would stop an agent that skipped a step.

### Ownership

Nothing says who approves a change to a shared library that every app compiles
in, or who may deploy or roll back which app. The repo has no `CODEOWNERS`
file, and `main` requires a passing check but no approval. Once there is more
than one contributor, a human approval is required to merge
([Pull request approval](#pull-request-approval)). With one maintainer
neither would mean much; with several teams they are the first thing to decide,
and the answers shape steps 1 and 2.

### Deployment drift

A library fix reaches an app only when that app is built and deployed again
([point 3](#point-3-does-one-shared-change-reach-both-apps-with-separate-deploys)).
After a bad library change, nothing shows which apps still run it. The command
from step 1 would: each build records its commit in `build-info.json`.

### Dependency upkeep

AppKit is pinned to one exact version in both apps, the template and, as a
range of that minor, the UI library's peer. Nothing opens update pull requests,
and an AppKit upgrade across every app at once has not been rehearsed.

An update bot is the usual answer. Dependabot is built into GitHub and is
turned on with one file, `.github/dependabot.yml`; Renovate does the same job
with more control over grouping and scheduling. Either can cover the npm
packages, the GitHub Actions the workflows use, and grouped updates so that
AppKit moves in every app in one pull request. Neither was tried here, so
whether each handles this workspace's pnpm version and its `overrides` is not
known. Three things an update bot would meet here:

- A pull request that changes a library needs a changeset
  ([Changing a library](#changing-a-library)), so a bot's would fail the check
  until one is added.
- The external review workflow skips pull requests that Dependabot opens,
  because those runs get none of the repo's secrets. Such a pull request is
  reviewed only when a person adds the `re-review` label. No bot has opened
  one here.
- Each app's `package.json` carries its own copy of the `overrides`, kept the
  same as the root list by hand
  ([above](#what-did-the-default-template-need-to-live-in-a-pnpm-workspace)).
  A bot that updates one and not the other would make them drift.

### Template drift

`templates/orchard-app` is copied once, by `databricks apps init`. An app made
from it gets none of the template's later changes, and nothing reports how far
an app has fallen behind. A check that compares each app's scaffold files with
the template would show it; bringing an app up to date would stay a person's
work.

### Post-deploy verification

`deploy:app` reports that the app is running, and no more. A build that starts
but serves a broken page is found by a person. A smoke check after each deploy
that calls `rollback:app` when it fails would close that gap, and would extend
automatic rollback from a deploy that fails to a deploy that succeeds and is
broken. It would have to
run only straight after a deploy: on Free Edition an app stops 24 hours after
one, and a check on a timer would read that as a failure. The page sits behind
workspace sign-in, so the check also needs an identity that may open the app.

### Rollback and data

A rollback restores an app's code and nothing else
([Limits](#limits)). Neither app owns any state. Once one does, for example a
Lakebase database or tables it writes, a build that changed the schema cannot
be undone by redeploying the build before it. That needs its own rule, such as
schema changes that the previous build can still read, before the first such
app ships.

## Cut order and what was not done

The spec set the order in which work would be dropped if time ran short.

| Cut order, first to go first    | Outcome                                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. GitHub Actions               | **Partly cut.** Deploying from CI was not built or tried. `.github/workflows/checks.yml` runs the checks; it first ran on pull request #28. |
| 2. The lint rule                | Done.                                                                                                                                       |
| 3. The whole-repo fallback      | Not done: not needed, because building and uploading worked.                                                                                |
| 4. The custom template          | Done.                                                                                                                                       |
| 5. The control run              | Done.                                                                                                                                       |
| 6. Polishing for public readers | Done for this README. The `README.md` files under `apps/` and `templates/` are still largely the AppKit scaffold's text.                    |

Also not done:

- Rebuilding an app as plain Vite + React (the spec's escape hatch) was not
  needed.
- The free trial was not used.
- A visual design round and an external model review were skipped on purpose
  for the POC. The review workflow was added later and runs on pull requests
  now ([Pull request approval](#pull-request-approval)). The architecture doc
  was added later too, with per-app rollback:
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
