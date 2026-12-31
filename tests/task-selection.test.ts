import { readdirSync, readFileSync } from "node:fs";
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
