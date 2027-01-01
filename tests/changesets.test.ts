/**
 * Seam: release logic (unit). The decision behind the checks workflow's
 * changeset step: does a PR that changes a library say what kind of change it
 * is? The fixtures are the changed files and the changesets in the tree. The
 * command that gathers them from git is run in a small made-up repo.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type Change,
  type Changeset,
  judgeChangesets,
} from "../scripts/changesets.ts";
import { cleanEnv, git, run } from "./repo-copy.ts";

const checkout = path.resolve(import.meta.dirname, "..");

const libraries = [
  { name: "@orchard/data", folder: "packages/data" },
  { name: "@orchard/ui", folder: "packages/ui" },
];

const added = (path: string): Change => ({ status: "A", path });
const modified = (path: string): Change => ({ status: "M", path });
const deleted = (path: string): Change => ({ status: "D", path });

const changeset = (name: string, ...releases: string[]): Changeset => ({
  file: `.changeset/${name}.md`,
  text: `---\n${releases.map((line) => `${line}\n`).join("")}---\n\nWhat changed.\n`,
});
const dataMinor = changeset("quiet-pears", '"@orchard/data": minor');
const uiPatch = changeset("red-apples", "'@orchard/ui': patch");
const empty: Changeset = {
  file: ".changeset/empty-crate.md",
  text: "---\n---\n",
};

/** The verdict on a PR that adds `changesets`, as well as making `changes`. */
function judge(
  changes: Change[],
  changesets: Changeset[] = [],
  pullRequest = { headRef: "some-branch", sameRepo: true },
) {
  return judgeChangesets({
    libraries,
    changes: [...changes, ...changesets.map(({ file }) => added(file))],
    changesets,
    pullRequest,
  });
}

describe("a change to a library", () => {
  it("fails with no changeset, and says which library and what to run", () => {
    const verdict = judge([modified("packages/ui/src/app-header.tsx")]);

    expect(verdict.pass).toBe(false);
    expect(verdict.message).toContain("@orchard/ui");
    expect(verdict.message).not.toContain("@orchard/data");
    expect(verdict.message).toContain("pnpm changeset");
  });

  it.each([
    added("packages/data/src/new.ts"),
    deleted("packages/data/src/index.ts"),
    modified("packages/data/src/index.test.ts"),
    modified("packages/data/README.md"),
    modified("packages/data/tsdown.config.ts"),
    modified("packages/data/package.json"),
  ])("counts $status $path", (change) => {
    expect(judge([change]).pass).toBe(false);
  });

  it("passes with a changeset that names the library", () => {
    expect(
      judge([modified("packages/data/src/index.ts")], [dataMinor]).pass,
    ).toBe(true);
  });

  it("passes with an empty changeset, which says no release is needed", () => {
    expect(
      judge([modified("packages/data/src/index.test.ts")], [empty]).pass,
    ).toBe(true);
  });

  // It would never be published.
  it("fails when the changeset names the other library only", () => {
    const verdict = judge(
      [
        modified("packages/data/src/index.ts"),
        modified("packages/ui/src/index.ts"),
      ],
      [dataMinor],
    );

    expect(verdict.pass).toBe(false);
    expect(verdict.message).toContain("@orchard/ui");
    expect(verdict.message).not.toContain("@orchard/data");
  });

  it("passes when each library changed is named", () => {
    expect(
      judge(
        [
          modified("packages/data/src/index.ts"),
          modified("packages/ui/src/index.ts"),
        ],
        [dataMinor, uiPatch],
      ).pass,
    ).toBe(true);
  });

  // Changesets wait on `main` until the next release. Only the PR's own count.
  it.each([[[]], [[modified(dataMinor.file)]]])(
    "fails when the changeset was there before the PR (%j)",
    (changes) => {
      expect(
        judgeChangesets({
          libraries,
          changes: [modified("packages/data/src/index.ts"), ...changes],
          changesets: [dataMinor, empty],
          pullRequest: { headRef: "some-branch", sameRepo: true },
        }).pass,
      ).toBe(false);
    },
  );
});

describe("a change that touches no library", () => {
  it("passes without a changeset", () => {
    expect(
      judge([
        modified("apps/cider-tally/client/src/App.tsx"),
        modified("README.md"),
        modified("pnpm-lock.yaml"),
        // Not a library's folder, though it starts like one.
        added("packages/data-notes/index.ts"),
      ]).pass,
    ).toBe(true);
  });

  it("passes with no change at all", () => {
    expect(judge([]).pass).toBe(true);
  });

  // The folder's own readme is not a changeset.
  it("passes with an edit to .changeset/README.md", () => {
    expect(
      judgeChangesets({
        libraries,
        changes: [added(".changeset/README.md")],
        changesets: [{ file: ".changeset/README.md", text: "# Changesets\n" }],
        pullRequest: { headRef: "some-branch", sameRepo: true },
      }).pass,
    ).toBe(true);
  });
});

// Only the release PR consumes them. Deleted otherwise, what it said would
// never be released.
describe("a changeset the PR deletes", () => {
  it.each([
    ["on its own", [], []],
    [
      "beside a change to the library",
      [modified("packages/data/src/a.ts")],
      [],
    ],
    ["with an empty one added", [], [empty]],
    ["with another that names the library", [], [uiPatch]],
  ])("fails %s, and names the file", (_, changes, changesets) => {
    const verdict = judge([...changes, deleted(dataMinor.file)], changesets);

    expect(verdict.pass).toBe(false);
    expect(verdict.message).toContain(dataMinor.file);
  });

  it("passes where it is the folder's readme", () => {
    expect(judge([deleted(".changeset/README.md")]).pass).toBe(true);
  });
});

// A changeset the version run cannot use would break the release after merging.
describe("a changeset the PR adds", () => {
  it.each([
    ["no front matter", "Just words.\n"],
    ["a kind that is not one", '---\n"@orchard/data": huge\n---\n'],
    ["a line that is not a release", "---\n@orchard/data\n---\n"],
    ["a package that is not a library", '---\n"cider-tally": patch\n---\n'],
  ])("fails with %s", (_, text) => {
    const verdict = judge([], [{ file: ".changeset/bad.md", text }]);

    expect(verdict.pass).toBe(false);
    expect(verdict.message).toContain(".changeset/bad.md");
  });
});

describe("the release PR", () => {
  const release = [
    modified("packages/data/package.json"),
    added("packages/data/CHANGELOG.md"),
    modified("packages/ui/package.json"),
    modified("packages/ui/CHANGELOG.md"),
    deleted(dataMinor.file),
    deleted(uiPatch.file),
  ];
  const ours = { headRef: "changeset-release/main", sameRepo: true };

  it("passes without adding a changeset", () => {
    expect(judge(release, [], ours).pass).toBe(true);
  });

  it.each([
    ["the branch has another name", { ...ours, headRef: "release" }],
    ["the branch is a fork's", { ...ours, sameRepo: false }],
  ])("is not exempt when %s", (_, pullRequest) => {
    expect(judge(release, [], pullRequest).pass).toBe(false);
  });

  it("is not exempt when it also edits a library's source", () => {
    expect(
      judge([...release, modified("packages/ui/src/index.ts")], [], ours).pass,
    ).toBe(false);
  });

  it("is not exempt when it consumes no changeset", () => {
    expect(judge([modified("packages/data/package.json")], [], ours).pass).toBe(
      false,
    );
  });
});

describe("pnpm run check:changesets <base-ref>", () => {
  let temp: string;
  let root: string;

  const write = (file: string, text: string) => {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  const commit = (message: string) => {
    git(root, "add", "--all");
    git(root, "commit", "--quiet", "--message", message);
  };
  const manifest = (file: string, name: string, more = {}) =>
    write(file, JSON.stringify({ name, version: "0.0.0", ...more }));

  /** Runs the command as the checks workflow does, with `env` from the PR. */
  const check = (
    args: string[],
    env: Record<string, string> = {},
    cwd = root,
  ) =>
    run("node", ["scripts/check-changesets.ts", ...args], cwd, cleanEnv(env));

  beforeEach(() => {
    temp = mkdtempSync(path.join(tmpdir(), "changesets-"));
    root = path.join(temp, "repo");
    mkdirSync(path.join(root, "scripts"), { recursive: true });
    // Whole, so that no import of the command's is left behind.
    cpSync(path.join(checkout, "scripts"), path.join(root, "scripts"), {
      recursive: true,
    });
    write("package.json", '{ "type": "module" }');
    manifest("packages/data/package.json", "@orchard/data");
    manifest("packages/tools/package.json", "tools", { private: true });
    write("packages/data/src/index.ts", "export {};\n");
    // Already waiting to be released.
    write(dataMinor.file, dataMinor.text);
    git(root, "init", "--quiet", "--initial-branch=main");
    commit("base");
    git(root, "switch", "--quiet", "--create", "work");
  });
  afterEach(() => rmSync(temp, { recursive: true, force: true }));

  const changeData = () => {
    write("packages/data/src/index.ts", "export const more = 1;\n");
    commit("change data");
  };

  it("fails a library change, then passes once the changeset is committed", () => {
    changeData();

    const without = check(["main"]);
    expect(without.status, without.output).toBe(1);
    expect(without.output).toContain("@orchard/data");

    write(".changeset/more.md", '---\n"@orchard/data": patch\n---\n\nMore.\n');
    commit("say so");

    const withOne = check(["main"]);
    expect(withOne.status, withOne.output).toBe(0);
  });

  it("does not ask it of a private package", () => {
    write("packages/tools/index.ts", "export {};\n");
    commit("change tools");

    expect(check(["main"]).status).toBe(0);
  });

  it("judges what the branch changed, not what the base gained since", () => {
    write("notes.txt", "x\n");
    commit("no library");
    git(root, "switch", "--quiet", "main");
    changeData();
    git(root, "switch", "--quiet", "work");

    expect(check(["main"]).status).toBe(0);
  });

  it("knows the release PR by the head branch the workflow passes", () => {
    rmSync(path.join(root, dataMinor.file));
    manifest("packages/data/package.json", "@orchard/data", {
      version: "0.1.0",
    });
    commit("Version Packages");
    const env = {
      GITHUB_REPOSITORY: "o/r",
      PR_HEAD_REPO: "o/r",
      PR_HEAD_REF: "changeset-release/main",
    };

    const release = check(["main"], env);
    expect(release.status, release.output).toBe(0);
    expect(check(["main"], { ...env, PR_HEAD_REPO: "fork/r" }).status).toBe(1);
    expect(check(["main"]).status).toBe(1);
  });

  it("fails a PR that deletes a changeset waiting on the base", () => {
    rmSync(path.join(root, dataMinor.file));
    commit("drop it");

    const result = check(["main"]);

    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain(dataMinor.file);
  });

  // The PR checkout is a merge commit, fetched two deep.
  it("works on a shallow merge commit against its first parent", () => {
    changeData();
    git(root, "switch", "--quiet", "--create", "merged", "main");
    git(root, "merge", "--quiet", "--no-ff", "--message", "merge", "work");
    const shallow = path.join(temp, "shallow");
    git(temp, "clone", "--quiet", "--depth=2", `file://${root}`, shallow);

    const result = check(["HEAD^1"], {}, shallow);

    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain("@orchard/data");
  });

  // A base that is not there must not read as a PR that changed nothing.
  it.each([[[]], [["no-such-branch"]]])("judges nothing, given %j", (args) => {
    const result = check(args);

    expect(result.status, result.output).toBe(2);
  });
});
