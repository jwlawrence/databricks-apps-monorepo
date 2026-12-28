import { appkitServerConfig } from "@databricks/appkit/tsdown";

const isShared = (id: string) => id.startsWith("@orchard/");

// AppKit's server build preset leaves every bare import external. The shared
// packages are workspace-only TypeScript source, so they are compiled in.
export default appkitServerConfig((base) => ({
  ...base,
  noExternal: [/^@orchard\//],
  // AppKit's base always sets `external`; only its type says it may not.
  external: (id: string) => !isShared(id) && (base.external?.(id) ?? false),
}));
