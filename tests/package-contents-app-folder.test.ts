/**
 * Seam: package contents. What an external consumer would install: a library is
 * packed with pnpm, as a release does, and the tarball is what gets inspected.
 * Everything happens in a temporary copy of the repo.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { copyRepo, run } from "./repo-copy.ts";

const repo = path.resolve(import.meta.dirname, "..");
const MINUTE = 60_000;

let copyRoot: string;

beforeAll(() => {
  const copy = copyRepo();
  copyRoot = copy.root;
  return copy.remove;
}, 10 * MINUTE);

const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));

/** Writes a file of the copy, and the folders it is in. */
function write(file: string, text: string): void {
  const target = path.join(copyRoot, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
}

function mustRun(command: string, args: string[], cwd: string): string {
  const { status, output } = run(command, args, cwd);
  expect(status, output).toBe(0);
  return output;
}

describe("@orchard/data, packed with pnpm", () => {
  /** A folder outside the workspace with the package installed by unpacking. */
  let consumer: string;
  let installed: string;
  let files: string[];

  beforeAll(() => {
    // A second source file, in a folder, shows that output files map one to
    // one to source files, and its test that no test is shipped.
    write(
      "packages/data/src/lots/label.ts",
      'export const lotLabel = (id: string): string => ["Lot", id].join(" ");\n',
    );
    write(
      "packages/data/src/lots/label.test.ts",
      'import { lotLabel } from "./label";\n\nlotLabel("1");\n',
    );
    write(
      "packages/data/src/index.ts",
      `${readFileSync(path.join(copyRoot, "packages/data/src/index.ts"), "utf8")}export { lotLabel } from "./lots/label";\n`,
    );
    // No ticket writes one: the first version run does.
    write("packages/data/CHANGELOG.md", "# @orchard/data\n");
    // Left by an earlier build: it must not be shipped.
    write("packages/data/dist/stale.js", "export const stale = true;\n");

    consumer = path.join(copyRoot, "..", "consumer");
    installed = path.join(consumer, "node_modules/@orchard/data");
    mkdirSync(installed, { recursive: true });
    const tarball = path.join(consumer, "data.tgz");
    mustRun(
      "pnpm",
      ["pack", "--out", tarball],
      path.join(copyRoot, "packages/data"),
    );
    mustRun(
      "tar",
      ["-xzf", tarball, "-C", installed, "--strip-components=1"],
      consumer,
    );
    files = readdirSync(installed, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) =>
        path.relative(installed, path.join(entry.parentPath, entry.name)),
      )
      .sort();
  }, 5 * MINUTE);

  it("holds only the built output, the manifest, a readme and the changelog", () => {
    expect(files).toEqual([
      "CHANGELOG.md",
      "README.md",
      "dist/index.d.ts",
      "dist/index.js",
      "dist/lots/label.d.ts",
      "dist/lots/label.js",
      "package.json",
    ]);
  });

  it("exports its built output, with type declarations", () => {
    expect(json(path.join(installed, "package.json")).exports).toEqual({
      ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
    });
  });

  it("has no private flag and no workspace dependency", () => {
    const manifest = readFileSync(path.join(installed, "package.json"), "utf8");
    expect(JSON.parse(manifest)).not.toHaveProperty("private");
    expect(manifest).not.toMatch(/workspace:/);
  });

  it("is ES modules that a consumer imports by name", () => {
    write(
      "../consumer/use.mjs",
      [
        'import { getHarvestRows, lotLabel } from "@orchard/data";',
        "console.log(lotLabel(getHarvestRows()[0].id));",
        "",
      ].join("\n"),
    );
    expect(mustRun(process.execPath, ["use.mjs"], consumer).trim()).toBe(
      "Lot LOT-001",
    );
    // Unbundled: one module imports the other rather than holding a copy.
    expect(
      readFileSync(path.join(installed, "dist/index.js"), "utf8"),
    ).toContain('from "./lots/label.js"');
  });

  it("type-checks in a consumer", () => {
    write(
      "../consumer/use.ts",
      [
        'import { getHarvestRows, type HarvestRow } from "@orchard/data";',
        "export const row: HarvestRow | undefined = getHarvestRows()[0];",
        "// @ts-expect-error: the rows are typed, not `any`.",
        "getHarvestRows()[0]?.noSuchColumn;",
        "",
      ].join("\n"),
    );
    write(
      "../consumer/tsconfig.json",
      JSON.stringify({
        compilerOptions: {
          strict: true,
          module: "preserve",
          noEmit: true,
          types: [],
        },
        files: ["use.ts"],
      }),
    );
    mustRun(
      path.join(copyRoot, "node_modules/.bin/tsc"),
      ["-p", "tsconfig.json"],
      consumer,
    );
  });
});

describe("the library build", () => {
  const dist = () => path.join(copyRoot, "packages/data/dist");

  it(
    "is restored from the task cache, output and all",
    () => {
      mustRun("pnpm", ["run", "build:libs"], copyRoot);
      rmSync(dist(), { recursive: true, force: true });

      const again = mustRun("pnpm", ["run", "build:libs"], copyRoot);

      expect(again).toContain("1 cached, 1 total");
      expect(existsSync(path.join(dist(), "index.js"))).toBe(true);
      expect(existsSync(path.join(dist(), "index.d.ts"))).toBe(true);
    },
    2 * MINUTE,
  );
});

describe("what is published", () => {
  const projects = (folder: string) =>
    readdirSync(path.join(repo, folder)).map((name) =>
      json(path.join(repo, folder, name, "package.json")),
    );

  // Changesets publishes every workspace package that is not private.
  it("is the libraries alone: every other workspace package is private", () => {
    const published = [...projects("apps"), ...projects("packages")]
      .filter((manifest) => manifest.private !== true)
      .map((manifest) => manifest.name);

    expect(published).toEqual(["@orchard/data"]);
  });

  // An app made from a template may be added to this workspace.
  it("is not an app made from the template", () => {
    for (const name of readdirSync(path.join(repo, "templates"))) {
      const manifest = json(path.join(repo, "templates", name, "package.json"));
      expect(manifest.private, name).toBe(true);
    }
  });
});
