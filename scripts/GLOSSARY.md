# Build and deploy

The language of turning one app into a build, deploying it as its own
Databricks App, and putting it back on an earlier build.

## Language

### Builds

**Deployable app folder**:
The prebuilt folder that is uploaded as one app's source, with the shared
packages compiled in.
_Avoid_: bundle, artifact, dist

**Build**:
The contents of one deployable app folder. The same build can be deployed many
times.
_Avoid_: version, release

**Build hash**:
A hash of a build's files that is the same for two builds with the same files,
whatever commit or time they were made at.
_Avoid_: checksum, version, digest

**Build info**:
The record a build carries of its commit, whether the working tree was dirty,
its build hash and its build time.
_Avoid_: metadata, manifest

### Checks

**Task**:
One unit of the checks that can be skipped by itself: one project's type check,
tests or build, or one of the root's.
_Avoid_: job, step, target

**Task cache**:
The stored results of tasks, each kept under a key made from everything the
task reads.
_Avoid_: build cache, artifact cache

**Cache hit**:
A task that was not run because the task cache held a result for its key, which
was restored instead.
_Avoid_: skip, no-op

### Deployments

**Deployment**:
One act of putting a build on an app, identified by the platform's deployment
id.
_Avoid_: release, version

**Active deployment**:
The deployment an app is on now.
_Avoid_: current version, live build

**Snapshot folder**:
The platform's own copy of the source of one deployment, named by its
deployment id.
_Avoid_: backup, archive

**Original build**:
A deployment made from the app's own workspace folder, so of a build that was
just built.
_Avoid_: first deploy, source deployment

**Rollback deployment**:
A deployment made from another deployment's snapshot folder, so of a build
that ran before.
_Avoid_: redeploy, revert, copy

**Origin**:
The original build that a deployment's build first came from, reached by
following rollback deployments back.
_Avoid_: source, parent, root

### Rollback

**Mark**:
A record that the build of an origin is bad. Every build is good until marked.
_Avoid_: flag, tag, blocklist entry

**Target**:
The build a rollback goes to.
_Avoid_: destination, previous version

**Guard**:
The refusal to deploy a new build whose build hash is that of a marked build.
_Avoid_: check, gate, block

### Libraries and releases

Giving the shared packages versions and publishing them for apps outside this
repo. A version here belongs to a library, never to a build or a deployment.

**Library**:
A shared package that is published: one under `packages/` that is not private.
_Avoid_: module, component package

**Version**:
The number a library is published under. It says nothing about a build or a
deployment.
_Avoid_: build, release number

**Changeset**:
A record, added by a pull request, of which libraries it changes and what kind
of change each is. An empty one says no release is needed.
_Avoid_: change note, changelog entry

**Pending changeset**:
A changeset on `main` that no release has consumed yet.
_Avoid_: open changeset, unreleased note

**Version run**:
Turning the pending changesets into raised versions and changelog entries, and
removing them.
_Avoid_: bump, release run

**Release PR**:
The standing pull request that holds the result of the version run. Merging it
is the only way a library's version changes.
_Avoid_: version PR, bump PR

**Unreleased**:
A library still at the version it was created with, which is never published.
_Avoid_: draft, pre-release

**Registry**:
The private npm-compatible service the libraries are published to and
installed from.
_Avoid_: repository, package store
