# Glossary Map

## Contexts

- [Build and deploy](./scripts/GLOSSARY.md): how an app is checked and becomes
  a build, a deployment and, when it goes wrong, a rollback
- [Libraries and releases](./packages/GLOSSARY.md): how the shared packages
  get versions and are published for apps outside this repo

The apps have no glossary of their own yet.

## Relationships

- **Apps → Build and deploy**: each app in `apps/` is built into one deployable
  app folder, with the shared packages it imports compiled in.
- **Libraries and releases → Build and deploy**: an app here compiles a
  library's source in, so its build never depends on a library's version. Build
  and deploy avoids "version" and "release" for a build; here they belong to a
  library.
