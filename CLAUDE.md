# databricks-apps-monorepo

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues (via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: a root `GLOSSARY-MAP.md` points at one `GLOSSARY.md` per app/package, with system-wide ADRs in `docs/adr/`. See `docs/agents/domain.md`.

## Dev workflow

A feature goes through these steps in order: grill, spec, visual design round
(UI only), tickets, implement, review of the whole branch, docs, pre-merge
checks and pull request, external review. Read `docs/agents/workflow.md` before
starting one, and stop after each step to check with the person you are working
with. A small change (a bug fix, a copy tweak, a one-file change) skips the
workflow: say so and make it.

Always:

- Never commit to `main`, and never bypass the pre-commit hook.
- Run `pnpm run check` before opening a pull request. Use pnpm only.
- A change under `packages/*` needs a changeset (`pnpm changeset`).
- Tickets are implemented by the `ticket-implementer` agent
  (`.claude/agents/`), one per ticket in its own worktree.
- Never handle a token, key or password. The repo is public: keep workspace
  hosts, profile names and user names out of it.

## Shared packages

Apps in `apps/*` share code from `packages/*`. Use what is there before writing
it again in an app, and add no other UI library.

- `@orchard/ui` (`packages/ui`): shared React components and theme. Exports
  `AppHeader`, `SortableTable` and `theme.css`.
- `@orchard/data` (`packages/data`): the data apps show. Exports
  `getHarvestRows()` and the `HarvestRow` type.

`packages/ui/src/index.ts` and `packages/data/src/index.ts` list the current
exports.
