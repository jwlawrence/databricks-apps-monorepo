# databricks-apps-monorepo

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues (via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: a root `GLOSSARY-MAP.md` points at one `GLOSSARY.md` per app/package, with system-wide ADRs in `docs/adr/`. See `docs/agents/domain.md`.

## Shared packages

Apps in `apps/*` share code from `packages/*`. Use what is there before writing
it again in an app, and add no other UI library.

- `@orchard/ui` (`packages/ui`): shared React components and theme. Exports
  `AppHeader`, `SortableTable` and `theme.css`.
- `@orchard/data` (`packages/data`): the data apps show. Exports
  `getHarvestRows()` and the `HarvestRow` type.

`packages/ui/src/index.ts` and `packages/data/src/index.ts` list the current
exports.
