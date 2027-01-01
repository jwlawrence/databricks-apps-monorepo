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
  symlinkSync,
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

/** Every file below `dir`, relative to it, sorted. */
const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();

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

/**
 * Packs a library of the copy and unpacks it in `consumer`, a folder outside
 * the workspace, as installing it would. Returns where it is.
 */
function packInto(consumer: string, name: "data" | "ui"): string {
  const installed = path.join(consumer, "node_modules/@orchard", name);
  mkdirSync(installed, { recursive: true });
  const tarball = path.join(consumer, `${name}.tgz`);
  mustRun(
    "pnpm",
    ["pack", "--out", tarball],
    path.join(copyRoot, "packages", name),
  );
  mustRun(
    "tar",
    ["-xzf", tarball, "-C", installed, "--strip-components=1"],
    consumer,
  );
  return installed;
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
    installed = packInto(consumer, "data");
    files = filesIn(installed);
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

describe("@orchard/ui, packed with pnpm", () => {
  let consumer: string;
  let installed: string;
  let manifest: Record<string, unknown>;

  beforeAll(() => {
    // No ticket writes one: the first version run does.
    write("packages/ui/CHANGELOG.md", "# @orchard/ui\n");
    // Left by an earlier build: it must not be shipped.
    write("packages/ui/dist/stale.js", "export const stale = true;\n");

    consumer = path.join(copyRoot, "..", "ui-consumer");
    installed = packInto(consumer, "ui");
    manifest = json(path.join(installed, "package.json"));

    // The peers a consumer has: linked from the copy, not installed.
    for (const [from, peer] of [
      ["packages/ui", "@databricks/appkit-ui"],
      ["packages/ui", "@types/react"],
      ["packages/ui", "react"],
      ["apps/harvest-board", "react-dom"],
      ["apps/harvest-board", "tailwindcss"],
    ] as const) {
      const link = path.join(consumer, "node_modules", peer);
      mkdirSync(path.dirname(link), { recursive: true });
      symlinkSync(path.join(copyRoot, from, "node_modules", peer), link);
    }
  }, 5 * MINUTE);

  it("holds only the built output, the manifest, a readme and the changelog", () => {
    expect(filesIn(installed)).toEqual([
      "CHANGELOG.md",
      "README.md",
      "dist/app-header.d.ts",
      "dist/app-header.js",
      "dist/index.d.ts",
      "dist/index.js",
      "dist/sort-rows.d.ts",
      "dist/sort-rows.js",
      "dist/sortable-table.d.ts",
      "dist/sortable-table.js",
      "dist/theme.css",
      "package.json",
    ]);
  });

  it("exports its built output and theme, with type declarations", () => {
    expect(manifest.exports).toEqual({
      ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
      "./theme.css": "./dist/theme.css",
    });
  });

  it("has no private flag and no workspace dependency", () => {
    expect(manifest).not.toHaveProperty("private");
    expect(JSON.stringify(manifest)).not.toMatch(/workspace:/);
  });

  it("accepts any patch of the AppKit UI minor the apps pin, and no other minor", () => {
    const apps = ["apps", "templates"].flatMap((folder) =>
      readdirSync(path.join(repo, folder)).map(
        (name) =>
          json(path.join(repo, folder, name, "package.json")).dependencies[
            "@databricks/appkit-ui"
          ] as string,
      ),
    );
    // In the repo the pins stay exact, and all on one version.
    const [pin = ""] = apps;
    expect(pin).toMatch(/^\d+\.\d+\.\d+$/);
    expect(new Set(apps).size).toBe(1);
    const [major, minor] = pin.split(".");

    expect(
      (manifest.peerDependencies as Record<string, string>)[
        "@databricks/appkit-ui"
      ],
    ).toBe(`~${major}.${minor}.0`);
  });

  it(
    "is ES modules whose components a consumer renders",
    () => {
      write(
        "../ui-consumer/use.mjs",
        [
          'import { AppHeader, SortableTable } from "@orchard/ui";',
          'import { createElement } from "react";',
          'import { renderToStaticMarkup } from "react-dom/server";',
          'console.log(renderToStaticMarkup(createElement(AppHeader, { title: "Pears" })));',
          "console.log(renderToStaticMarkup(createElement(SortableTable, {",
          '  rows: [{ id: "Conference" }],',
          '  columns: [{ key: "id", header: "Variety" }],',
          "  getRowKey: (row) => row.id,",
          "})));",
          "",
        ].join("\n"),
      );
      // Bundled first, as a consumer's build does: AppKit UI's own files are
      // not ones Node loads as they are.
      mustRun(
        path.join(copyRoot, "node_modules/.bin/tsdown"),
        [
          "use.mjs",
          "--no-config",
          "--platform",
          "node",
          "--out-dir",
          "bundled",
        ],
        consumer,
      );
      const markup = mustRun(process.execPath, ["bundled/use.mjs"], consumer);
      expect(markup).toContain("Orchard Apps");
      expect(markup).toContain("Pears");
      expect(markup).toContain("Conference");
    },
    MINUTE,
  );

  it(
    "type-checks in a consumer",
    () => {
      write(
        "../ui-consumer/use.ts",
        [
          'import { AppHeader, SortableTable } from "@orchard/ui";',
          'AppHeader({ title: "Pears" });',
          "// @ts-expect-error: the props are typed, not `any`.",
          "AppHeader({});",
          "SortableTable({",
          '  rows: [{ id: "Conference" }],',
          "  // @ts-expect-error: a column is a property of the rows.",
          '  columns: [{ key: "noSuchColumn", header: "Variety" }],',
          "  getRowKey: (row) => row.id,",
          "});",
          "",
        ].join("\n"),
      );
      write(
        "../ui-consumer/tsconfig.json",
        JSON.stringify({
          compilerOptions: {
            strict: true,
            module: "preserve",
            noEmit: true,
            types: [],
            lib: ["es2022", "dom"],
            skipLibCheck: true,
          },
          files: ["use.ts"],
        }),
      );
      mustRun(
        path.join(copyRoot, "node_modules/.bin/tsc"),
        ["-p", "tsconfig.json"],
        consumer,
      );
    },
    MINUTE,
  );

  // `source(none)` turns off Tailwind's own scanning, so a class in the output
  // was found by the theme's directive, in the files beside it.
  it(
    "has a theme that puts its components' classes in a consumer's styles",
    () => {
      write(
        "../ui-consumer/styles.mjs",
        [
          'import { createRequire } from "node:module";',
          `const app = createRequire(${JSON.stringify(path.join(copyRoot, "apps/harvest-board/package.json"))});`,
          'const tailwind = app("@tailwindcss/postcss");',
          'const postcss = createRequire(app.resolve("@tailwindcss/postcss"))("postcss");',
          "const styles = [",
          "  '@import \"tailwindcss\" source(none);',",
          "  '@import \"@orchard/ui/theme.css\";',",
          '].join("\\n");',
          "const built = await postcss([tailwind({ base: import.meta.dirname })])",
          '  .process(styles, { from: "styles.css" });',
          "console.log(built.css);",
          "",
        ].join("\n"),
      );
      // A consumer ignores where the package is and where its files are, and
      // Tailwind has to scan them all the same.
      mustRun("git", ["init", "--quiet"], consumer);
      write("../ui-consumer/.gitignore", "node_modules/\ndist/\n");
      const css = mustRun(process.execPath, ["styles.mjs"], consumer);
      // Used by the header, the table's sort buttons and nothing else here.
      expect(css).toContain(".bg-\\(--orchard-brand\\)");
      expect(css).toContain(".-ml-3");
    },
    MINUTE,
  );
});

describe("the library build", () => {
  const built = [
    "packages/data/dist/index.js",
    "packages/data/dist/index.d.ts",
    "packages/ui/dist/index.js",
    "packages/ui/dist/index.d.ts",
    "packages/ui/dist/theme.css",
  ];

  it(
    "is restored from the task cache, output and all",
    () => {
      mustRun("pnpm", ["run", "build:libs"], copyRoot);
      for (const library of ["data", "ui"]) {
        rmSync(path.join(copyRoot, "packages", library, "dist"), {
          recursive: true,
          force: true,
        });
      }

      const again = mustRun("pnpm", ["run", "build:libs"], copyRoot);

      expect(again).toContain("2 cached, 2 total");
      for (const file of built) {
        expect(existsSync(path.join(copyRoot, file)), file).toBe(true);
      }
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

    expect(published).toEqual(["@orchard/data", "@orchard/ui"]);
  });

  // An app made from a template may be added to this workspace.
  it("is not an app made from the template", () => {
    for (const name of readdirSync(path.join(repo, "templates"))) {
      const manifest = json(path.join(repo, "templates", name, "package.json"));
      expect(manifest.private, name).toBe(true);
    }
  });
});
