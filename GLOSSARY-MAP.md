# Glossary Map

## Contexts

- [Build and deploy](./scripts/GLOSSARY.md): how an app is checked and becomes
  a build, a deployment and, when it goes wrong, a rollback

The apps and shared packages have no glossary of their own yet.

## Relationships

- **Apps → Build and deploy**: each app in `apps/` is built into one deployable
  app folder, with the shared packages it imports compiled in.
