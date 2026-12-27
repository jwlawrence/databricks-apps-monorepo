import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // `.spec.ts` is left out on purpose: AppKit apps use it for browser tests.
    include: ["**/*.test.{ts,tsx}"],
    exclude: [...configDefaults.exclude, "**/dist/**"],
  },
});
