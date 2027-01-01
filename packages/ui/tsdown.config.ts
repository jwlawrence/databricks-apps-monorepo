import { defineConfig } from "tsdown";

// What is published. In the repo, apps import the source and never this.
export default defineConfig({
  // Unbundled: one output file for each source file.
  entry: ["src/**/*.{ts,tsx}", "!src/**/*.test.{ts,tsx}"],
  unbundle: true,
  format: "esm",
  // Runs in a browser and in Node, so the files are `.js` and `.d.ts`.
  platform: "neutral",
  dts: true,
  // Beside the components: the theme's `@source "."` scans its own folder.
  copy: ["src/theme.css"],
  // A restore from the task cache deletes no files, so each build starts empty.
  clean: true,
});
