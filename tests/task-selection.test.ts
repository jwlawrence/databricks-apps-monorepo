/**
 * Task selection: which tasks an edit would make the runner run again. A task
 * whose hash an edit leaves alone would be restored from the task cache.
 */
import { readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listApps } from "../scripts/apps.ts";
import { changed, dryRunRepo } from "./task-selection/harness.ts";

const names = ["build", "typecheck"];
const APPS = listApps(path.resolve(import.meta.dirname, "..")).sort();
const [app] = APPS as [string];
const comment = (text: string) => `${text}\n// edited\n`;

let repo: ReturnType<typeof dryRunRepo>;
beforeEach(() => {
  repo = dryRunRepo();
});
afterEach(() => repo.cleanup());

/** The tasks that `edit` would make the runner run again. */
function selectedBy(edit: () => void): string[] {
  const before = repo.tasks(names);
  edit();
  return changed(before, repo.tasks(names));
}

describe("which tasks an edit selects", () => {
  it("no edit selects nothing", () => {
    expect(selectedBy(() => {})).toEqual([]);
  });

  // The runner skips a project that lacks the script without saying so, so the
  // projects are read from the folders, not from the runner.
  it("every app has a build and a type check, every package a type check, every library a build", () => {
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
      "@orchard/data#build",
      "@orchard/ui#build",
    ];

    expect(Object.keys(repo.tasks(names)).sort()).toEqual(expected.sort());
  });

  it("an edit to an app selects that app's tasks only", () => {
    expect(
      selectedBy(() => repo.edit(`apps/${app}/client/src/App.tsx`, comment)),
    ).toEqual([`${app}#build`, `${app}#typecheck`]);
  });

  it("an edit to the data package selects it and the apps that import it", () => {
    expect(
      selectedBy(() => repo.edit("packages/data/src/index.ts", comment)),
    ).toEqual([
      "@orchard/data#build",
      "@orchard/data#typecheck",
      ...APPS.flatMap((app) => [`${app}#build`, `${app}#typecheck`]),
    ]);
  });
  it("an edit to the UI package selects it and the apps that import it", () => {
    expect(
      selectedBy(() => repo.edit("packages/ui/src/index.ts", comment)),
    ).toEqual([
      "@orchard/ui#build",
      "@orchard/ui#typecheck",
      ...APPS.flatMap((app) => [`${app}#build`, `${app}#typecheck`]),
    ]);
  });
});

// A library's build is for publishing. Apps compile its source in, so adding
// one moved no app task's hash. Comparing with and without the `build` script
// would not show it: the manifest is a file of the library, which every app is
// keyed by. So the build task is changed instead.
it.each(["@orchard/data#build", "@orchard/ui#build"])(
  "no app task waits for %s or is keyed by it",
  (library) => {
    const before = repo.tasks(names);
    expect(before[library]).toBeDefined();
    // Each app task waits for its own transit node and for nothing else.
    for (const app of APPS) {
      for (const name of names) {
        expect(before[`${app}#${name}`]?.dependencies).toEqual([
          `${app}#transit`,
        ]);
      }
    }

    repo.edit("turbo.json", (text) =>
      text.replace(`"${library}": {`, `"${library}": { "env": ["MADE_UP"],`),
    );

    expect(changed(before, repo.tasks(names))).toEqual([library]);
  },
);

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
  it("by the branch's changes, an app edit also selects the app folder test", () => {
    repo.branch();
    repo.edit(`apps/${app}/client/src/App.tsx`, comment);

    expect(repo.affected(all)).toEqual([
      FOLDER,
      ...of(app, "build", "test", "typecheck"),
    ]);
  });

  it("by the branch's changes, a README edit selects nothing", () => {
    repo.branch();
    repo.edit("README.md", comment);

    expect(repo.affected(all)).toEqual([]);
  });

  it("each shared package has its own tests", () => {
    const tasks = Object.keys(repo.tasks(["test"]));
    expect(tasks).toEqual(
      expect.arrayContaining(["@orchard/data#test", "@orchard/ui#test"]),
    );
  });

  it("an edit to an app's source selects its tasks and the app folder test", () => {
    expect(editing(`apps/${app}/client/src/App.tsx`)).toEqual([
      FOLDER,
      ...of(app, "build", "test", "typecheck"),
    ]);
  });

  it("an edit to the data package selects it, the apps and the app folder test", () => {
    expect(editing("packages/data/src/index.ts")).toEqual([
      FOLDER,
      ...of("@orchard/data", "build", "test", "typecheck"),
      ...APPS.flatMap((app) => of(app, "build", "test", "typecheck")),
    ]);
  });

  it("an edit to the scripts selects their tests, the root type check and the app folder test", () => {
    expect(editing("scripts/deploy.ts")).toEqual([FOLDER, SCRIPTS, ROOT_TYPES]);
  });

  it("an edit to a README selects nothing", () => {
    expect(editing("README.md")).toEqual([]);
    expect(editing("scripts/GLOSSARY.md")).toEqual([]);
  });

  it.each([
    `apps/${app}/README.md`,
    `apps/${app}/NOTES.md`,
    "packages/data/NOTES.md",
    "packages/ui/GLOSSARY.md",
    // Neither ships, though both are named much like one that does.
    "packages/data/RELEASING.md",
    "packages/ui/CHANGES.md",
  ])("an edit to %s, a project's documentation, selects nothing", (file) => {
    expect(editing(file)).toEqual([]);
  });

  // A library's README and changelog ship in its package, and the package test
  // looks at what is packed.
  it.each([
    "packages/data/README.md",
    "packages/ui/README.md",
    "packages/data/CHANGELOG.md",
    "packages/ui/CHANGELOG.md",
  ])("an edit to %s, which ships, selects the app folder test only", (file) => {
    expect(editing(file)).toEqual([FOLDER]);
  });

  // The folder test's inputs name what is in a library's root, file by file.
  it.each([
    "packages/data/package.json",
    "packages/data/tsconfig.json",
    "packages/ui/tsdown.config.ts",
    "packages/ui/.gitignore",
    "packages/ui/LICENSE",
    "packages/ui/src/theme.css",
  ])("an edit to %s selects the app folder test", (file) => {
    // A new line only: a manifest takes no comment.
    expect(selected(() => repo.edit(file, (text) => `${text}\n`))).toContain(
      FOLDER,
    );
  });

  // The package test checks that it is private.
  it("an edit to a template's manifest selects the app folder test", () => {
    expect(editing("templates/orchard-app/package.json")).toContain(FOLDER);
  });

  it.each(["data", "ui"])(
    "an edit to the %s library's build configuration selects its build",
    (library) => {
      expect(editing(`packages/${library}/tsdown.config.ts`)).toContain(
        `@orchard/${library}#build`,
      );
    },
  );

  it("by the branch's changes, an app's README selects nothing", () => {
    repo.branch();
    repo.edit(`apps/${app}/README.md`, comment);

    expect(repo.affected(all)).toEqual([]);
  });

  // Tailwind reads class names out of any text file where it looks, Markdown
  // included, so there a .md file changes the built CSS.
  it.each([`apps/${app}/client/NOTES.md`, `apps/${app}/client/src/NOTES.md`])(
    "an edit to %s, which the build reads, selects that app's build",
    (file) => {
      expect(editing(file)).toContain(`${app}#build`);
    },
  );

  it("an edit to Markdown beside the UI package's source selects every app's build", () => {
    expect(editing("packages/ui/src/NOTES.md")).toEqual(
      expect.arrayContaining(APPS.map((app) => `${app}#build`)),
    );
  });

  it("adding an app selects the scripts' tests", () => {
    expect(
      selected(() =>
        repo.edit(
          "apps/sample-app/package.json",
          () => `{ "name": "sample-app" }\n`,
        ),
      ),
    ).toContain(SCRIPTS);
  });

  it("renaming an app selects the scripts' tests", () => {
    expect(
      selected(() =>
        renameSync(
          path.join(repo.root, "apps", app),
          path.join(repo.root, "apps/pear-board"),
        ),
      ),
    ).toContain(SCRIPTS);
  });

  it("removing an app selects the scripts' tests", () => {
    expect(
      selected(() =>
        rmSync(path.join(repo.root, "apps", app), { recursive: true }),
      ),
    ).toContain(SCRIPTS);
  });

  // Its ignore rules decide which files the copies these tests work on hold.
  it.each([`apps/${app}/.gitignore`, "packages/ui/.gitignore"])(
    "an edit to %s selects the scripts' tests",
    (file) => {
      expect(editing(file)).toContain(SCRIPTS);
    },
  );

  // The version run's test reads it. No task reads a changeset in the repo.
  it("an edit to the Changesets configuration selects the scripts' tests", () => {
    expect(editing(".changeset/config.json")).toEqual([SCRIPTS]);
    expect(editing(".changeset/first-release-ui.md")).toEqual([]);
  });

  it("an edit to the Biome configuration selects the scripts' tests", () => {
    expect(
      selected(() => repo.edit("biome.json", (text) => `${text}\n`)),
    ).toEqual([SCRIPTS]);
  });

  // The root `turbo` script sets strict mode and the Node key, and no other
  // hash has it. Those tests read the script, so they must not stay green.
  it("an edit to the root turbo script selects the scripts' tests", () => {
    expect(
      selected(() =>
        repo.edit("package.json", (text) =>
          text.replace(" TASK_NODE_VERSION=$(node --version)", ""),
        ),
      ),
    ).toContain(SCRIPTS);
  });

  it("an edit to a test of the app folder leaves the scripts' tests", () => {
    expect(editing("tests/deployable-app-folder.test.ts")).toEqual([
      FOLDER,
      ROOT_TYPES,
    ]);
  });

  // Vitest looks for its configuration in the project it runs in only: apps
  // have their own and the packages none, so no project reads the root one.
  it("an edit to the root test configuration selects the root tasks only", () => {
    expect(editing("vitest.config.ts")).toEqual([FOLDER, SCRIPTS, ROOT_TYPES]);
  });

  // The app's build reads its .env files. The copy the app folder test builds
  // in leaves ignored files out, so they are nothing to that test.
  it("an app's .env selects its build and not the app folder test", () => {
    expect(editing("apps/cider-tally/.env")).toEqual(["cider-tally#build"]);
    expect(editing("apps/cider-tally/client/.env.local")).toEqual([
      "cider-tally#build",
    ]);
  });

  // The root tasks list their own inputs, which turns off the runner's habit of
  // leaving ignored files out. A check writes these after it has hashed.
  it("files that installing and building leave behind select nothing", () => {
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
          "packages/data/dist/index.js",
          "packages/data/dist/index.d.ts",
          "packages/ui/dist/index.js",
          "packages/ui/dist/theme.css",
          ".turbo/turbo-test.log",
          "build/apps/cider-tally/build-info.json",
        ]) {
          repo.edit(file, comment);
        }
      }),
    ).toEqual([]);
  });
});
