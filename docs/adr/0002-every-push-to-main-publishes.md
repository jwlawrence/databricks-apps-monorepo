# Every push to `main` publishes, and only the release PR changes a version

The spec (issue #30, story 22) asked that merging the release PR be the only
thing that publishes the libraries. The release workflow instead runs its
publish step on every push to `main`. The step publishes each library version
the registry does not have, so on most pushes it does nothing.

A publish tied to the release PR's merge is lost when that one run cannot
publish: the registry is not configured yet (the likely state at the first
release), the registry is down, or the run fails. Nothing would then publish
that version until someone ran the command by hand with the token. Publishing
on every push makes the next push retry it.

The cost is that the publish step no longer knows a release was intended, so
the guarantee moves to the other end: **only the release PR may change a
library's version or remove a changeset.** `check:changesets` fails any other
pull request that does either, or that empties a changeset or edits one so that
it no longer releases a library it did. The release PR is known by its head
branch, by being in this repo and not a fork, and by what it changes: it
removes changesets and touches nothing in a library but its manifest and
changelog.

## Considered options

- **Publish only on the release PR's merge.** What the spec asked for. Rejected
  for the lost publish above.
- **Publish on every push, and check again at publish time** that the version
  came from a release PR. Not done: there is nothing on `main` to check it
  against but the history, and the PR check already covers it where the repo
  settings below hold.

## Consequences

- The design is only as strong as two repo settings, which no file here can
  set: the changeset check must be required on `main`, and direct pushes to
  `main` must be blocked. Without them a version can reach `main`, and the
  registry, with no release PR.
- The check runs the pull request's own copy of the script. A PR that edits
  `scripts/changesets.ts` or the workflow can weaken it, so such a PR needs a
  reviewer's eye; the check is not a control by itself.
- What is published is the library's source on `main` at the time. After a
  skipped or failed publish, a later push publishes that version with whatever
  the library holds by then, which may be more than the release PR showed.
- Nothing is published while any library is at 0.0.0, so a new library holds
  back the others until its first release PR is merged.
- `pnpm publish` makes no git tags, so there are no GitHub releases.
