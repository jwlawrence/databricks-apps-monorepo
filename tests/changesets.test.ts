/**
 * Seam: release logic (unit). The decision behind the checks workflow's
 * changeset step: does a PR that changes a library say what kind of change it
 * is? The fixtures are the changed files and the changesets in the tree. The
 * command that gathers them from git is run in a small made-up repo.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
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

/** A library that was at `baseVersion` on the base branch, if it was there. */
const library = (
  folder: string,
  version = "0.1.0",
  baseVersion: string | undefined = version,
) => ({
  name: `@orchard/${folder}`,
  folder: `packages/${folder}`,
  version,
  baseVersion,
});

const libraries = [library("data"), library("ui")];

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

// A pending changeset is a promise to release. Edited, it still makes it.
describe("a changeset the PR edits", () => {
  /** The verdict on a PR that leaves `dataMinor` reading `text`. */
  const edit = (text: string) =>
    judgeChangesets({
      libraries,
      changes: [modified(dataMinor.file)],
      changesets: [{ file: dataMinor.file, text, baseText: dataMinor.text }],
      pullRequest: { headRef: "some-branch", sameRepo: true },
    });

  it.each([
    ["names no library any more", "---\n---\n"],
    ["names another library in its place", uiPatch.text],
    ["cannot be read", "What changed.\n"],
    // Changesets consumes such a one and raises no version.
    ["turns the release into none", '---\n"@orchard/data": none\n---\n'],
    [
      "names a package that is not a library",
      '---\n"@orchard/data": minor\n"left-pad": patch\n---\n',
    ],
  ])("fails when it %s, and names the file", (_, text) => {
    const verdict = edit(text);

    expect(verdict.pass).toBe(false);
    expect(verdict.message).toContain(dataMinor.file);
  });

  it.each([
    [
      "says it in other words",
      '---\n"@orchard/data": minor\n---\n\nBetter words.\n',
    ],
    [
      "changes the kind of release",
      '---\n"@orchard/data": patch\n---\n\nWhat changed.\n',
    ],
    [
      "names one more library",
      '---\n"@orchard/data": minor\n"@orchard/ui": patch\n---\n',
    ],
  ])("passes when it %s", (_, text) => {
    expect(edit(text).message).toBe("Changesets: nothing missing.");
  });

  it("passes when a library it named for no release is still so named", () => {
    const none = '---\n"@orchard/data": none\n---\n';

    expect(
      judgeChangesets({
        libraries,
        changes: [modified(dataMinor.file)],
        changesets: [
          { file: dataMinor.file, text: `${none}\nWords.\n`, baseText: none },
        ],
        pullRequest: { headRef: "some-branch", sameRepo: true },
      }).pass,
    ).toBe(true);
  });
});

// Every push to `main` publishes the version in the manifest.
describe("a library's version", () => {
  const raised = [library("data", "0.2.0", "0.1.0"), library("ui")];
  const judgeRaised = (
    changes: Change[],
    changesets: Changeset[],
    headRef = "some-branch",
  ) =>
    judgeChangesets({
      libraries: raised,
      changes: [...changes, ...changesets.map(({ file }) => added(file))],
      changesets,
      pullRequest: { headRef, sameRepo: true },
    });
  const manifest = modified("packages/data/package.json");

  it.each([
    ["with a changeset that names it", dataMinor],
    ["with an empty changeset", empty],
  ])("fails when raised by hand, %s", (_, changeset) => {
    const verdict = judgeRaised([manifest], [changeset]);

    expect(verdict.pass).toBe(false);
    expect(verdict.message).toContain("@orchard/data");
    expect(verdict.message).toContain("0.1.0");
    expect(verdict.message).toContain("0.2.0");
    expect(verdict.message).not.toContain("@orchard/ui");
  });

  it("passes in the release PR", () => {
    const verdict = judgeRaised(
      [manifest, deleted(dataMinor.file)],
      [],
      "changeset-release/main",
    );

    expect(verdict.pass, verdict.message).toBe(true);
  });

  // Not on the base as a library: new, renamed, or private until now.
  const judgeNew = (version: string) =>
    judgeChangesets({
      libraries: [
        { ...library("crates", version), baseVersion: undefined },
        ...libraries,
      ],
      changes: [added("packages/crates/package.json"), added(empty.file)],
      changesets: [empty],
      pullRequest: { headRef: "some-branch", sameRepo: true },
    });

  it("starts at 0.0.0 in a new library", () => {
    expect(judgeNew("0.0.0").pass).toBe(true);

    const verdict = judgeNew("1.0.0");
    expect(verdict.pass).toBe(false);
    expect(verdict.message).toContain("@orchard/crates");
    expect(verdict.message).toContain("0.0.0");
  });
});

// A changeset the version run cannot use would break the release after merging.
describe("a changeset the PR adds", () => {
  it.each([
    ["no front matter", "Just words.\n"],
    ["a kind that is not one", '---\n"@orchard/data": huge\n---\n'],
    ["a line that is not a release", "---\n@orchard/data\n---\n"],
    ["a package that is not a library", '---\n"cider-tally": patch\n---\n'],
    // Changesets cannot read these either, so the version run would stop.
    ["braces beside a release", '---\n{}\n"@orchard/ui": patch\n---\n'],
    ["braces twice", "---\n{}\n{}\n---\n"],
    // Changesets takes its front matter from the first `---` it finds.
    [
      "words before the front matter",
      'Words --- first\n---\n"@orchard/data": patch\n---\n',
    ],
    ["a scoped name with no quotes", "---\n@orchard/ui: patch\n---\n"],
    ["no space before the kind", '---\n"@orchard/ui":patch\n---\n'],
    [
      "a library named twice",
      '---\n"@orchard/data": patch\n"@orchard/data": none\n---\n',
    ],
  ])("fails with %s", (_, text) => {
    const verdict = judge([], [{ file: ".changeset/bad.md", text }]);

    expect(verdict.pass).toBe(false);
    expect(verdict.message).toContain(".changeset/bad.md");
  });
});

// The check reads changesets by its own rules, which must never be looser than
// Changesets' own: one it lets through and Changesets cannot read stops the
// version run on `main`.
describe("a changeset the check can read", () => {
  // Changesets' parser is a dependency of its command line, not of this repo.
  const fromCli = createRequire(
    createRequire(import.meta.url).resolve("@changesets/cli/package.json"),
  );
  const loaded = fromCli("@changesets/parse");
  const parse: (text: string) => unknown = loaded.default ?? loaded;

  const data = '"@orchard/data": patch';
  const ui = "'@orchard/ui': minor";
  const frontMatters = [
    "",
    "{}",
    "{}\n{}",
    `{}\n${data}`,
    `${data}\n{}`,
    data,
    ui,
    `${data}\n${ui}`,
    `${data}\n\n${ui}`,
    `${data}\n${data}`,
    `${data}\n"@orchard/data": none`,
    "@orchard/data: patch",
    '"@orchard/data":patch',
    '"@orchard/data":   patch  ',
    ` ${data}`,
    `${data}\n ${ui}`,
    `${data} # why`,
    `? ${data}`,
    `- ${data}`,
    `{${data}}`,
    '"@orchard/data": "patch"',
    '"@orchard/data": Patch',
    '"@orchard/data": none',
    "orchard-data: patch",
    `${data}\r\n${ui}\r`,
    `\t${data}`,
  ];

  // Around the front matter. Changesets looks for the first `---` anywhere,
  // in the middle of a line too.
  const befores = ["", "\n\n", "Words first.\n", "Words --- first\n", "  "];
  const afters = ["\n\nWhat changed.\n", "\n", "", " \n---\n", "x\n---\n"];

  it.each(
    frontMatters.flatMap((frontMatter) =>
      befores.flatMap((before) =>
        afters.map((after) => [`${before}---\n${frontMatter}\n---${after}`]),
      ),
    ),
  )("can be read by Changesets too: %j", (text) => {
    const readable = !judgeChangesets({
      libraries: [...libraries, library("orchard-data")].map((each) =>
        each.folder === "packages/orchard-data"
          ? { ...each, name: "orchard-data" }
          : each,
      ),
      changes: [added(".changeset/sample.md")],
      changesets: [{ file: ".changeset/sample.md", text }],
      pullRequest: { headRef: "some-branch", sameRepo: true },
    }).message.includes("cannot be read");

    if (readable) expect(() => parse(text)).not.toThrow();
  });

  it("reads the forms the command writes", () => {
    for (const text of [dataMinor.text, uiPatch.text, empty.text]) {
      expect(judge([], [{ file: ".changeset/sample.md", text }]).pass).toBe(
        true,
      );
    }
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

  it("fails a PR that empties a changeset waiting on the base", () => {
    write(dataMinor.file, "---\n---\n");
    commit("gut it");

    const result = check(["main"]);

    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain(dataMinor.file);
  });

  /** Commits a manifest edit, with an empty changeset beside it. */
  const editManifest = (folder: string, name: string, more = {}) => {
    manifest(`packages/${folder}/package.json`, name, more);
    write(empty.file, empty.text);
    commit("edit a manifest");
  };

  it.each([
    ["raises a library's version", "data", "@orchard/data"],
    ["publishes a package that was private", "tools", "tools"],
    ["renames a library at a released version", "data", "@orchard/more"],
    ["adds a library at a released version", "more", "@orchard/more"],
  ])("fails a PR that %s", (_, folder, name) => {
    editManifest(folder, name, { version: "0.1.0" });

    const result = check(["main"]);

    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain(name);
    expect(result.output).toContain("0.1.0");
  });

  it("passes a library that moves to another folder as it is", () => {
    git(root, "mv", "packages/data", "packages/produce");
    write(empty.file, empty.text);
    commit("move");

    const result = check(["main"]);

    expect(result.status, result.output).toBe(0);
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
