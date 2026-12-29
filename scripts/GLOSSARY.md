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
