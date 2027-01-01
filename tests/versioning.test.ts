/**
 * Seam: release logic (unit). What the version run does with this repo's
 * Changesets configuration and manifests. It runs on a copy of those files
 * alone, with changesets of its own: the ones in the repo are consumed by each
 * release.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listApps } from "../scripts/apps.ts";
import { judgeChangesets } from "../scripts/changesets.ts";
import { cleanEnv, git, run } from "./repo-copy.ts";

const repo = path.resolve(import.meta.dirname, "..");
const changesetCli = path.join(repo, "node_modules/.bin/changeset");
const libraries = ["data", "ui"] as const;

let root: string;

const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const write = (file: string, text: string) => {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
};
const copy = (file: string) =>
  write(file, readFileSync(path.join(repo, file), "utf8"));
const version = (library: string): string =>
  JSON.parse(read(`packages/${library}/package.json`)).version;

const appManifests = () =>
  listApps(repo).map((app) => `apps/${app}/package.json`);

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "versioning-"));
  for (const file of [
    "package.json",
    "pnpm-workspace.yaml",
    ".changeset/config.json",
    ...appManifests(),
  ]) {
    copy(file);
  }
  // At a known version, whatever has been released since.
  for (const library of libraries) {
    const file = `packages/${library}/package.json`;
    const manifest = JSON.parse(readFileSync(path.join(repo, file), "utf8"));
    write(file, JSON.stringify({ ...manifest, version: "0.0.0" }));
  }
  git(root, "init", "--quiet", "--initial-branch=main");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--message", "base");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function versionRun(changesets: Record<string, string>): void {
  for (const [name, text] of Object.entries(changesets)) {
    write(`.changeset/${name}.md`, text);
  }
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--message", "changesets");
  const { status, output } = run(changesetCli, ["version"], root, cleanEnv());
  expect(status, output).toBe(0);
}

describe("changeset version", () => {
  it("versions each library on its own, and writes its changelog", () => {
    versionRun({
      one: '---\n"@orchard/ui": minor\n---\n\nA new header.\n',
    });

    expect(version("ui")).toBe("0.1.0");
    expect(read("packages/ui/CHANGELOG.md")).toContain("A new header.");
    expect(version("data")).toBe("0.0.0");
    expect(existsSync(path.join(root, "packages/data/CHANGELOG.md"))).toBe(
      false,
    );
    expect(readdirSync(path.join(root, ".changeset"))).not.toContain("one.md");
  });

  // Both libraries are what the apps depend on.
  it("leaves the apps as they are, though the libraries they use move", () => {
    const before = appManifests().map(read);

    versionRun({
      both: '---\n"@orchard/data": minor\n"@orchard/ui": major\n---\n\nBoth.\n',
    });

    expect(version("data")).toBe("0.1.0");
    expect(version("ui")).toBe("1.0.0");
    expect(appManifests().map(read)).toEqual(before);
    for (const app of listApps(repo)) {
      expect(existsSync(path.join(root, "apps", app, "CHANGELOG.md"))).toBe(
        false,
      );
    }
  });
});

// Changesets writes it into the release PR, which has to pass `biome ci`, and
// indents the blank lines of a summary in a way Biome's formatter refuses.
describe("a changelog the version run writes", () => {
  it("passes the lint, whatever paragraphs and lists the summary has", () => {
    versionRun({
      long: '---\n"@orchard/ui": minor\n---\n\nAdds:\n\n- one\n- two\n',
    });
    copy("biome.json");

    const { status, output } = run(
      path.join(repo, "node_modules/.bin/biome"),
      [
        "ci",
        "--vcs-enabled=false",
        // The changelog alone: the copy's manifests are written by this test.
        "--no-errors-on-unmatched",
        "packages/ui/CHANGELOG.md",
      ],
      root,
    );

    expect(status, output).toBe(0);
  });
});

// What an author commits is what the checks workflow has to be able to read.
describe("changeset add", () => {
  it.each([["--patch", "@orchard/ui", "--message", "A fix."], ["--empty"]])(
    "writes a file the changeset check accepts (%s)",
    (...args) => {
      const { status, output } = run(changesetCli, ["add", ...args], root);
      expect(status, output).toBe(0);
      const [file, ...others] = readdirSync(path.join(root, ".changeset"))
        .filter((name) => name.endsWith(".md"))
        .map((name) => `.changeset/${name}`);
      expect(others).toEqual([]);

      const verdict = judgeChangesets({
        libraries: [
          {
            name: "@orchard/ui",
            folder: "packages/ui",
            version: "0.0.0",
            baseVersion: "0.0.0",
          },
        ],
        changes: [
          { status: "M", path: "packages/ui/src/index.ts" },
          { status: "A", path: file as string },
        ],
        changesets: [{ file: file as string, text: read(file as string) }],
        pullRequest: { headRef: "work", sameRepo: true },
      });

      expect(verdict.pass, verdict.message).toBe(true);
    },
  );
});

// The pre-commit hook runs Biome over what is staged, and Biome reads the fence
// of a changeset's front matter as a Markdown heading underline.
describe("Biome, as the pre-commit hook runs it", () => {
  it("leaves a changeset as it was written", () => {
    const text = '---\n"@orchard/ui": patch\n---\n\nA fix.\n';
    copy("biome.json");
    write(".changeset/fix.md", text);

    const { status, output } = run(
      path.join(repo, "node_modules/.bin/biome"),
      ["check", "--write", "--no-errors-on-unmatched", ".changeset/fix.md"],
      root,
    );

    expect(status, output).toBe(0);
    expect(read(".changeset/fix.md")).toBe(text);
  });
});
