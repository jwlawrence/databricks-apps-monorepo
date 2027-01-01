# Libraries and releases

The language of giving the shared packages versions and publishing them for
apps outside this repo.

## Language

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
