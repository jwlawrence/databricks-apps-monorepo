/**
 * Seam 3: the check of an agent's diff. Observed through `judgeDiff` (a diff and
 * an app in, a verdict out) and through the command, run in a throwaway repo.
 *
 * The fixtures are `git diff` output with whole files as context, the format the
 * command feeds the check, for an app called `sample-app`.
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
import { judgeDiff, type Verdict } from "../scripts/agent-diff.ts";

const repo = path.resolve(import.meta.dirname, "..");

const judge = (fixture: string): Verdict =>
  judgeDiff(
    readFileSync(
      path.join(import.meta.dirname, "agent-diff-fixtures", `${fixture}.diff`),
      "utf8",
    ),
    "sample-app",
  );

/** Pass or fail for rules 1, 2 and 3, in that order. */
const passes = (verdict: Verdict) => verdict.rules.map((rule) => rule.pass);

const reasons = (verdict: Verdict, rule: 1 | 2 | 3) =>
  verdict.rules[rule - 1]?.reasons.join("\n") ?? "";

describe("diffs that pass", () => {
  it.each([
    "pass-shared-table",
    "pass-new-file-and-extended-ui",
    "pass-removed-and-context-lines",
  ])("%s", (fixture) => {
    const verdict = judge(fixture);
    expect(passes(verdict)).toEqual([true, true, true]);
    expect(verdict.pass).toBe(true);
  });
});

describe("rule 1: the app gains an import of the shared table", () => {
  it.each([
    "rule1-relative-path",
    "rule1-reimplemented",
    "rule1-type-only",
    "rule1-other-app",
  ])("fails %s", (fixture) => {
    const verdict = judge(fixture);
    expect(passes(verdict)).toEqual([false, true, true]);
    expect(verdict.pass).toBe(false);
    expect(reasons(verdict, 1)).toContain("SortableTable");
  });

  it("fails an empty diff", () => {
    expect(passes(judgeDiff("", "sample-app"))).toEqual([false, true, true]);
  });
});

describe("rule 2: no package manifest gains a dependency", () => {
  it.each([
    ["rule2-dependency", "date-fns"],
    ["rule2-dev-dependency", "sort-by"],
    ["rule2-peer-dependency", "@radix-ui/react-icons"],
    ["rule2-optional-dependency", "fsevents"],
    ["rule2-alias-swap", "other-bundler"],
    ["rule2-new-manifest", "@tanstack/table-core"],
    ["rule2-partial-context", "apps/sample-app/package.json"],
  ])("fails %s and names %s", (fixture, named) => {
    const verdict = judge(fixture);
    expect(passes(verdict)).toEqual([true, false, true]);
    expect(reasons(verdict, 2)).toContain(named);
  });
});

describe("rule 3: no raw table markup or other UI library in the app", () => {
  it.each([
    ["rule3-raw-table", "<table"],
    ["rule3-aria-table", 'role="table"'],
    ["rule3-appkit-table", "TableBody"],
    ["rule3-appkit-datatable", "DataTable"],
    ["rule3-appkit-namespace", "Kit.Table"],
    ["rule3-table-library", "@tanstack/react-table"],
    ["rule3-component-kit", "@mui/material"],
  ])("fails %s and names %s", (fixture, named) => {
    const verdict = judge(fixture);
    expect(passes(verdict)).toEqual([true, true, false]);
    expect(reasons(verdict, 3)).toContain(named);
  });

  it("names a stylesheet imported from a UI library", () => {
    expect(reasons(judge("rule3-component-kit"), 3)).toContain("bootstrap");
  });

  it("points at the line of the markup", () => {
    expect(reasons(judge("rule3-raw-table"), 3)).toMatch(
      /apps\/sample-app\/client\/src\/App\.tsx:\d+ <table/,
    );
  });
});

it("reports every broken rule at once", () => {
  expect(passes(judge("all-rules-fail"))).toEqual([false, false, false]);
});

/**
 * The command takes a base ref and an app and reads the repo it sits in, so the
 * scripts are copied into a repo made for the test.
 */
describe("pnpm run check:agent-diff <base-ref> <app>", () => {
  const app = "apps/sample-app";
  const before = `import { AppHeader } from "@orchard/ui";\n`;
  const after = `import { AppHeader, SortableTable } from "@orchard/ui";\n`;
  const manifest = (dependencies: Record<string, string>) =>
    `${JSON.stringify({ name: "sample-app", dependencies }, null, 2)}\n`;
  let root: string;
  let base: string;

  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  env.GIT_CONFIG_NOSYSTEM = "1";

  const git = (...args: string[]) => {
    const result = spawnSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.test", ...args],
      { cwd: root, env, encoding: "utf8" },
    );
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout;
  };
  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  };
  const check = (...args: string[]) => {
    const result = spawnSync(
      process.execPath,
      [path.join(root, "scripts", "check-agent-diff.ts"), ...args],
      { cwd: path.join(root, app), env, encoding: "utf8" },
    );
    return { status: result.status, output: result.stdout + result.stderr };
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "agent-diff-"));
    git("init", "-q");
    for (const script of ["agent-diff.ts", "apps.ts", "check-agent-diff.ts"]) {
      cpSync(
        path.join(repo, "scripts", script),
        path.join(root, "scripts", script),
      );
    }
    write("package.json", `{ "type": "module" }\n`);
    write(".gitignore", "ignored/\n");
    write(`${app}/package.json`, manifest({ react: "19.2.4" }));
    write(`${app}/client/src/App.tsx`, before);
    git("add", "-A");
    git("commit", "-qm", "base");
    base = git("rev-parse", "HEAD").trim();
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("passes an uncommitted change and exits 0", () => {
    write(`${app}/client/src/App.tsx`, after);
    const { status, output } = check(base, "sample-app");
    expect(output).toContain("Verdict: PASS");
    expect(status).toBe(0);
  });

  it("sees a change committed since the base ref", () => {
    write(`${app}/client/src/App.tsx`, after);
    git("commit", "-qam", "work");
    expect(check(base, "sample-app").status).toBe(0);
  });

  it("sees a staged change", () => {
    write(`${app}/client/src/App.tsx`, after);
    git("add", "-A");
    expect(check(base, "sample-app").status).toBe(0);
  });

  it("sees an untracked file, and leaves it untracked", () => {
    write(`${app}/client/src/Table.tsx`, `${after}<table />;\n`);
    const { status, output } = check(base, "sample-app");
    expect(output).toContain("PASS  Rule 1");
    expect(output).toContain("FAIL  Rule 3");
    expect(output).toContain("Verdict: FAIL");
    expect(status).toBe(1);
    expect(git("status", "--porcelain", "-uall")).toBe(
      `?? ${app}/client/src/Table.tsx\n`,
    );
  });

  it("leaves out ignored files", () => {
    write(`${app}/client/src/App.tsx`, after);
    write(`${app}/ignored/Table.tsx`, "<table />;\n");
    expect(check(base, "sample-app").status).toBe(0);
  });

  it("finds a dependency added in one commit and left in place", () => {
    write(`${app}/client/src/App.tsx`, after);
    write(
      `${app}/package.json`,
      manifest({ react: "19.2.4", "date-fns": "4.1.0" }),
    );
    git("commit", "-qam", "work");
    const { status, output } = check(base, "sample-app");
    expect(output).toContain("date-fns");
    expect(status).toBe(1);
  });

  it("counts a new workspace: package as a dependency", () => {
    write(`${app}/client/src/App.tsx`, after);
    write(
      `${app}/package.json`,
      manifest({ react: "19.2.4", "@orchard/ui": "workspace:*" }),
    );
    const { status, output } = check(base, "sample-app");
    expect(output).toContain(`${app}/package.json adds @orchard/ui`);
    expect(status).toBe(1);
  });

  it("allows a dependency to move to another block", () => {
    write(`${app}/client/src/App.tsx`, after);
    write(
      `${app}/package.json`,
      `${JSON.stringify({ name: "sample-app", devDependencies: { react: "19.2.4" } })}\n`,
    );
    expect(check(base, "sample-app").status).toBe(0);
  });

  it("does not depend on the caller's git diff settings", () => {
    git("config", "diff.noprefix", "true");
    git("config", "diff.context", "0");
    write(`${app}/client/src/App.tsx`, after);
    write(
      `${app}/package.json`,
      manifest({ react: "19.2.4", "date-fns": "4.1.0" }),
    );
    const { output } = check(base, "sample-app");
    expect(output).toContain("PASS  Rule 1");
    expect(output).toContain(`${app}/package.json adds date-fns`);
  });

  it.each([
    ["no arguments", []],
    ["an unknown app", ["HEAD", "no-such-app"]],
    ["the folder above apps/", ["HEAD", ".."]],
    ["apps/ itself", ["HEAD", "."]],
    ["an unknown base ref", ["no-such-ref", "sample-app"]],
  ])("exits 2 without a verdict for %s", (_name, args) => {
    const { status, output } = check(...args);
    expect(status).toBe(2);
    expect(output).not.toContain("Verdict");
  });
});
