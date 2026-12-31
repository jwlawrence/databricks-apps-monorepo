# CI relies on the task cache alone, and `build:app` is never cached

The checks run through a task runner (Turborepo) that restores a task from the
task cache when its inputs are unchanged. Two things about how it is used look
like oversights and are deliberate.

**CI and `pnpm run check` run every task; nothing is selected by git diff.**
Selecting only the tasks affected since a base commit skips work on the word of
that base, and a wrong base skips a check silently. With every task named, the
worst a bad cache restore from another branch can do is run a task that could
have been restored. A task is skipped only when its own key matches, and what a
key covers is tested (`tests/task-selection.test.ts`,
`tests/cache-keys.test.ts`). Affected-only selection exists as one local script,
`pnpm run check:affected`, for quick feedback, and is not part of `check` or CI.

**`build:app` is never a cached task; only the app's inner build is.** On every
run it reads the git state, writes the deployable app folder and stamps the
build info. Its result depends on the commit and on whether the working tree is
dirty, which no task key holds, so a restored `build:app` could carry another
commit's build info. The inner build depends only on files and declared
variables, so it is safe to restore, and the build hash is the same whether it
ran or was restored (`tests/cache-fidelity-app-folder.test.ts`). The guard in
`deploy:app`, the marks and rollback all match builds by that hash.

## Considered options

- **Affected-only selection in CI.** Rejected for the reason above. It would
  save little here: the cache already skips unchanged tasks.
- **A remote cache service.** Left for later. It needs a token and a service
  address, and this is a public repo. CI keeps the cache directory with the
  platform's cache action instead.
- **Caching `build:app` as a task.** Rejected for the reason above.

## Consequences

- A cache hit is only as good as the task's key. A file a task reads that its
  key leaves out gives a stale green check, so a new input of a root task has
  to be added in `turbo.json`.
- The Node version enters every key through the root `turbo` script, so the
  task runner is called only as `pnpm run turbo`.
