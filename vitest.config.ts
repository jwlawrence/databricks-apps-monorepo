import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // `.spec.ts` is left out so that browser tests, which commonly use that
    // suffix, are not picked up by Vitest.
    include: ["**/*.test.{ts,tsx}"],
    exclude: [...configDefaults.exclude, "**/dist/**", "build/**"],
  },
});
