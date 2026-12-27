---
name: building-app-ui
description: Builds UI in this repo's apps from the shared UI package. Use when adding or changing a page, component, layout, style or theme in an app under apps/, or in packages/ui.
---

# Building app UI

Compose app pages from `@orchard/ui`.

1. Read `packages/ui/src/index.ts`, at the repo root, for what it exports. Read
   the source of a component you plan to use for its props.
2. If a component there does the job, use it, imported from `@orchard/ui`, in
   place of a new one in the app or a lower-level primitive.
3. If something is missing and any app could use it, add it to `packages/ui/src`,
   export it from `index.ts`, and import it from `@orchard/ui`. Keep what only
   one app needs in that app.
4. Build from `@databricks/appkit-ui/react` for what `@orchard/ui` does not
   cover. Add no other UI library.

Theme colors are CSS variables in `packages/ui/src/theme.css`; use them rather
than colors of the app's own.

`apps/harvest-board/client/src/App.tsx` is a working page built this way.
