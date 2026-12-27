# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Layout: multi-context

This is a monorepo. Each app or package is its own context with its own domain language. A root `GLOSSARY-MAP.md` points at one `GLOSSARY.md` per context.

## Before exploring, read these

- **`GLOSSARY-MAP.md`** at the repo root: it points at one `GLOSSARY.md` per context. Read each one relevant to the topic.
- **`docs/adr/`**: system-wide decisions. Read the ADRs that touch the area you're about to work in.
- **`<context>/docs/adr/`** (e.g. `apps/<app>/docs/adr/`, `packages/<pkg>/docs/adr/`): context-scoped decisions for the context you're working in.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved. When it creates the first glossary, it goes in that context's directory, with an entry in the root `GLOSSARY-MAP.md`, not in a root `GLOSSARY.md`.

## File structure

```
/
├── GLOSSARY-MAP.md                    ← points at each context's GLOSSARY.md
├── docs/adr/                          ← system-wide decisions
├── apps/
│   └── <app>/
│       ├── GLOSSARY.md
│       └── docs/adr/                  ← context-specific decisions
└── packages/
    └── <pkg>/
        ├── GLOSSARY.md
        └── docs/adr/
```

A context is a workspace app or package. Shared packages with no domain language of their own don't need a glossary.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in the relevant context's `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids. The same word can mean different things in different contexts: use the definition from the context you're working in.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
