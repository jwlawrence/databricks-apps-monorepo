import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // `.spec.ts` is left out so that browser tests, which commonly use that
    // suffix, are not picked up by Vitest.
    include: ["**/*.test.{ts,tsx}"],
    // A template is source for `databricks apps init`, not a workspace member,
    // so its tests run only in the apps made from it.
    exclude: [
      ...configDefaults.exclude,
      "**/dist/**",
      "build/**",
      "templates/**",
    ],
  },
});
