/**
 * The lint rule against other UI libraries. Observed through `biome lint` with
 * the repo's own `biome.json`, run on made-up apps in a throwaway directory, so
 * that no forbidden import is ever part of the repo's code.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ALLOWED_PACKAGES } from "../scripts/agent-diff.ts";

const repo = path.resolve(import.meta.dirname, "..");
const RULE = "lint/style/noRestrictedImports";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ui-import-rule-"));
  cpSync(path.join(repo, "biome.json"), path.join(dir, "biome.json"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Lints one file of this code, and returns the specifiers the rule refuses. */
function refused(file: string, code: string): string[] {
  const target = path.join(dir, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, code);
  const run = spawnSync(
    path.join(repo, "node_modules", ".bin", "biome"),
    [
      "lint",
      "--vcs-enabled=false",
      "--reporter=github",
      "--max-diagnostics=none",
      file,
    ],
    { cwd: dir, encoding: "utf8" },
  );
  const lines = code.split("\n");
  const found = run.stdout
    .split("\n")
    .filter((line) => line.startsWith("::") && line.includes(RULE))
    .map((line) => {
      const at = Number(/,line=(\d+),/.exec(line)?.[1]);
      return /["']([^"']+)["']/.exec(lines[at - 1] ?? "")?.[1] ?? line;
    });
  expect(run.status, run.stdout + run.stderr).toBe(found.length ? 1 : 0);
  return found;
}

const imports = (specifiers: string[]) =>
  specifiers
    .map((from, index) => `import * as m${index} from "${from}";`)
    .join("\n");

const OTHER_UI = [
  "antd",
  "antd/es/button",
  "@mui/material",
  "@chakra-ui/react",
  "@radix-ui/react-dialog",
  "react-bootstrap",
  "bootstrap/dist/css/bootstrap.css",
  // Close to an allowed name, but not it.
  "@orchard/uikit",
  "antd/react",
];

describe("an app may not import another UI library", () => {
  it.each([
    "apps/sample-app/client/src/App.tsx",
    "apps/sample-app/server/server.ts",
    "templates/sample-template/client/src/App.tsx",
  ])("in %s", (file) => {
    expect(refused(file, imports(OTHER_UI))).toEqual(OTHER_UI);
  });

  it("however the import is written", () => {
    const code = [
      'import "side-effect-ui";',
      'export { Button } from "re-exported-ui";',
      'export * from "all-re-exported-ui";',
      'import type { Props } from "types-only-ui";',
      'export const lazy = () => import("lazy-ui");',
    ].join("\n");
    expect(refused("apps/sample-app/client/src/ways.ts", code)).toEqual([
      "side-effect-ui",
      "re-exported-ui",
      "all-re-exported-ui",
      "types-only-ui",
      "lazy-ui",
    ]);
  });
});

describe("an app may import", () => {
  it("every allowed package and its subpaths, its own files and Node", () => {
    const specifiers = [
      ...[...ALLOWED_PACKAGES].flatMap((name) => [name, `${name}/deep/part`]),
      "./near",
      "../../far",
      "@/lib/utils",
      "~/lib/utils",
      "#internal",
      "#internal/deep",
      "/favicon.svg",
      "node:path",
      "node:fs/promises",
    ];
    expect(
      refused("apps/sample-app/client/src/ok.ts", imports(specifiers)),
    ).toEqual([]);
  });
});

it("leaves code outside the apps and templates alone", () => {
  expect(refused("packages/sample/src/a.ts", imports(["antd"]))).toEqual([]);
});

it("allows the same packages as the agent diff check", () => {
  const config: {
    overrides: {
      linter: {
        rules: {
          style: {
            noRestrictedImports: {
              options: { patterns: { group: string[] }[] };
            };
          };
        };
      };
    }[];
  } = JSON.parse(readFileSync(path.join(repo, "biome.json"), "utf8"));
  const group =
    config.overrides[0]?.linter.rules.style.noRestrictedImports.options
      .patterns[0]?.group ?? [];
  const local = /^!(\.|\/|#|@\/|~\/|node:)/;
  const packages = group
    .filter((one) => one.startsWith("!") && !local.test(one))
    .map((one) => one.slice(1).replace(/\/\*\*$/, ""));
  expect([...new Set(packages)].sort()).toEqual([...ALLOWED_PACKAGES].sort());
});
