/**
 * Seam: `pnpm run use:published-libs <app folder>`, run as a process on a
 * made-up app outside the repo. That such an app then installs and builds is
 * for the consumer test.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { cleanEnv, run } from "./repo-copy.ts";

const repo = path.resolve(import.meta.dirname, "..");

const versionOf = (library: string): string =>
  JSON.parse(
    readFileSync(path.join(repo, "packages", library, "package.json"), "utf8"),
  ).version;

let app: string;

beforeEach(() => {
  const folder = mkdtempSync(path.join(tmpdir(), "use-published-"));
  app = folder;
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
});

const writeManifest = (manifest: object) =>
  writeFileSync(
    path.join(app, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

const manifestText = () => readFileSync(path.join(app, "package.json"), "utf8");

/** Runs the command as a developer in `from` would, naming `folder`. */
const replace = (folder: string, from = repo) =>
  run(
    "pnpm",
    ["--dir", repo, "run", "use:published-libs", folder],
    from,
    cleanEnv(),
  );

describe("the command that switches an app to the published libraries", () => {
  it("replaces the libraries' workspace ranges with their versions, and nothing else", () => {
    writeManifest({
      name: "made-up-app",
      private: true,
      dependencies: {
        "@orchard/data": "workspace:*",
        "@orchard/ui": "workspace:*",
        react: "19.2.4",
      },
      devDependencies: { "@orchard/other": "workspace:*" },
    });

    const { status, output } = replace(app);

    expect(status, output).toBe(0);
    expect(JSON.parse(manifestText())).toEqual({
      name: "made-up-app",
      private: true,
      dependencies: {
        "@orchard/data": `^${versionOf("data")}`,
        "@orchard/ui": `^${versionOf("ui")}`,
        react: "19.2.4",
      },
      // Not a library of this repo: nothing says which version it would be.
      devDependencies: { "@orchard/other": "workspace:*" },
    });
    expect(manifestText()).toMatch(/\n {2}"name"[\s\S]*\}\n$/);
  });

  it("takes a folder relative to where the command is run", () => {
    writeManifest({ dependencies: { "@orchard/ui": "workspace:*" } });

    const { status, output } = replace(".", app);

    expect(status, output).toBe(0);
    expect(manifestText()).toContain(`"^${versionOf("ui")}"`);
  });

  it("fails, and changes nothing, where there is no workspace range to replace", () => {
    writeManifest({ dependencies: { "@orchard/ui": "^1.0.0" } });
    const before = manifestText();

    const { status, output } = replace(app);

    expect(status).not.toBe(0);
    expect(output).toContain("workspace:");
    expect(manifestText()).toBe(before);
  });

  it.each([
    ["no folder is named", []],
    ["the folder has no package.json", ["no-such-folder"]],
  ])("says how it is used where %s", (_, args) => {
    const { status, output } = run(
      process.execPath,
      [path.join(repo, "scripts", "use-published-libs.ts"), ...args],
      app,
    );

    expect(status).not.toBe(0);
    expect(output).toContain("Usage: pnpm run use:published-libs <app folder>");
  });
});
