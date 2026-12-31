import { readdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { changed, copyRepo } from "./task-selection/harness.ts";

const names = ["build", "typecheck"];
const comment = (text: string) => `${text}\n// edited\n`;

let repo: ReturnType<typeof copyRepo>;
beforeEach(() => {
  repo = copyRepo();
});
afterEach(() => repo.cleanup());

/** The tasks that `edit` would make the runner run again. */
function selectedBy(edit: () => void): string[] {
  const before = repo.tasks(names);
  edit();
  return changed(before, repo.tasks(names));
}

describe("which tasks an edit selects", () => {
  test("no edit selects nothing", () => {
    expect(selectedBy(() => {})).toEqual([]);
  });

  // The runner skips a project that lacks the script without saying so, so the
  // projects are read from the folders, not from the runner.
  test("every app has a build and a type check, every package a type check", () => {
    const projects = (folder: string): string[] =>
      readdirSync(path.join(repo.root, folder)).map(
        (name) =>
          JSON.parse(
            readFileSync(
              path.join(repo.root, folder, name, "package.json"),
              "utf8",
            ),
          ).name,
      );
    const expected = [
      ...projects("apps").flatMap((app) => [
        `${app}#build`,
        `${app}#typecheck`,
      ]),
      ...projects("packages").map((name) => `${name}#typecheck`),
    ];

    expect(Object.keys(repo.tasks(names)).sort()).toEqual(expected.sort());
  });

  test("an edit to an app selects that app's tasks only", () => {
    expect(
      selectedBy(() =>
        repo.edit("apps/cider-tally/client/src/App.tsx", comment),
      ),
    ).toEqual(["cider-tally#build", "cider-tally#typecheck"]);
  });

  test("an edit to the data package selects it and the apps that import it", () => {
    expect(
      selectedBy(() => repo.edit("packages/data/src/index.ts", comment)),
    ).toEqual([
      "@orchard/data#typecheck",
      "cider-tally#build",
      "cider-tally#typecheck",
      "harvest-board#build",
      "harvest-board#typecheck",
    ]);
  });
});

test("a build task in a shared package is not one an app task waits for or is keyed by", () => {
  // Giving the package the script is an edit to the package, so it selects the
  // apps as any other does. What the build task then is must not matter to them.
  repo.edit("packages/data/package.json", (text) => {
    const manifest = JSON.parse(text);
    manifest.scripts.build = "tsc --noEmit";
    return JSON.stringify(manifest, null, 2);
  });
  const before = repo.tasks(names);
  // Each app task waits for its own transit node and for nothing else.
  for (const app of ["cider-tally", "harvest-board"]) {
    for (const name of names) {
      expect(before[`${app}#${name}`]?.dependencies).toEqual([
        `${app}#transit`,
      ]);
    }
  }

  repo.edit("turbo.json", (text) =>
    text.replace(
      '"tasks": {',
      '"tasks": { "@orchard/data#build": { "outputs": ["built/**"] },',
    ),
  );
  const after = repo.tasks(names);
  expect(changed(before, after)).toEqual(["@orchard/data#build"]);
});

describe("which tasks an edit selects, with the tests split", () => {
  // Every task `pnpm run check` runs through the runner.
  const all = [
    "build",
    "typecheck",
    "typecheck:root",
    "test",
    "test:scripts",
    "test:app-folder",
  ];
  const SCRIPTS = "//#test:scripts";
  const FOLDER = "//#test:app-folder";
  const ROOT_TYPES = "//#typecheck:root";

  function selected(edit: () => void): string[] {
    const before = repo.tasks(all);
    edit();
    return changed(before, repo.tasks(all));
  }
  const editing = (file: string) => selected(() => repo.edit(file, comment));
  const of = (project: string, ...tasks: string[]) =>
    tasks.map((task) => `${project}#${task}`);

  // What `pnpm run check:affected` asks of the runner, with no cache to go by.
  test("by the branch's changes, an app edit also selects the app folder test", () => {
    repo.branch();
    repo.edit("apps/cider-tally/client/src/App.tsx", comment);

    expect(repo.affected(all)).toEqual([
      FOLDER,
      ...of("cider-tally", "build", "test", "typecheck"),
    ]);
  });

  test("by the branch's changes, a README edit selects nothing", () => {
    repo.branch();
    repo.edit("README.md", comment);

    expect(repo.affected(all)).toEqual([]);
  });

  test("each shared package has its own tests", () => {
    const tasks = Object.keys(repo.tasks(["test"]));
    expect(tasks).toEqual(
      expect.arrayContaining(["@orchard/data#test", "@orchard/ui#test"]),
    );
  });

  test("an edit to an app's source selects its tasks and the app folder test", () => {
    expect(editing("apps/cider-tally/client/src/App.tsx")).toEqual([
      FOLDER,
      ...of("cider-tally", "build", "test", "typecheck"),
    ]);
  });

  test("an edit to the data package selects it, the apps and the app folder test", () => {
    expect(editing("packages/data/src/index.ts")).toEqual([
      FOLDER,
      ...of("@orchard/data", "test", "typecheck"),
      ...of("cider-tally", "build", "test", "typecheck"),
      ...of("harvest-board", "build", "test", "typecheck"),
    ]);
  });

  test("an edit to the scripts selects their tests, the root type check and the app folder test", () => {
    expect(editing("scripts/deploy.ts")).toEqual([FOLDER, SCRIPTS, ROOT_TYPES]);
  });

  test("an edit to a README selects nothing", () => {
    expect(editing("README.md")).toEqual([]);
    expect(editing("scripts/GLOSSARY.md")).toEqual([]);
  });

  test("adding an app selects the scripts' tests", () => {
    expect(
      selected(() =>
        repo.edit(
          "apps/sample-app/package.json",
          () => `{ "name": "sample-app" }\n`,
        ),
      ),
    ).toContain(SCRIPTS);
  });

  test("renaming an app selects the scripts' tests", () => {
    expect(
      selected(() =>
        renameSync(
          path.join(repo.root, "apps/harvest-board"),
          path.join(repo.root, "apps/pear-board"),
        ),
      ),
    ).toContain(SCRIPTS);
  });

  test("an edit to the Biome configuration selects the scripts' tests", () => {
    expect(
      selected(() => repo.edit("biome.json", (text) => `${text}\n`)),
    ).toEqual([SCRIPTS]);
  });

  // The root `turbo` script sets strict mode and the Node key, and no other
  // hash has it. Those tests read the script, so they must not stay green.
  test("an edit to the root turbo script selects the scripts' tests", () => {
    expect(
      selected(() =>
        repo.edit("package.json", (text) =>
          text.replace(" TASK_NODE_VERSION=$(node --version)", ""),
        ),
      ),
    ).toContain(SCRIPTS);
  });

  test("an edit to a test of the app folder leaves the scripts' tests", () => {
    expect(editing("tests/deployable-app-folder.test.ts")).toEqual([
      FOLDER,
      ROOT_TYPES,
    ]);
  });

  test("an edit to the test runner's configuration selects the app folder test", () => {
    expect(editing("vitest.config.ts")).toContain(FOLDER);
  });

  // The app's build reads its .env files. The copy the app folder test builds
  // in leaves ignored files out, so they are nothing to that test.
  test("an app's .env selects its build and not the app folder test", () => {
    expect(editing("apps/cider-tally/.env")).toEqual(["cider-tally#build"]);
    expect(editing("apps/cider-tally/client/.env.local")).toEqual([
      "cider-tally#build",
    ]);
  });

  // The root tasks list their own inputs, which turns off the runner's habit of
  // leaving ignored files out. A check writes these after it has hashed.
  test("files that installing and building leave behind select nothing", () => {
    expect(
      selected(() => {
        for (const file of [
          "apps/cider-tally/dist/server.js",
          "apps/cider-tally/client/dist/index.html",
          "apps/cider-tally/node_modules/.vite/results.json",
          "apps/cider-tally/tsconfig.tsbuildinfo",
          "apps/cider-tally/.smoke-test/trace.json",
          "apps/cider-tally/test-results/results.json",
          "apps/cider-tally/playwright-report/index.html",
          "apps/cider-tally/shared/appkit-types/serving.d.ts",
          "apps/cider-tally/client/.DS_Store",
          "tests/.DS_Store",
          "packages/ui/node_modules/.vite/results.json",
          ".turbo/turbo-test.log",
          "build/apps/cider-tally/build-info.json",
        ]) {
          repo.edit(file, comment);
        }
      }),
    ).toEqual([]);
  });
});
