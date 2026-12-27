/**
 * `pnpm run check:agent-diff <base-ref> <app>` judges what changed from the base
 * ref to the working tree: commits, staged and unstaged edits, and untracked
 * files that are not ignored. Exit status: 0 pass, 1 fail, 2 nothing judged.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { formatVerdict, judgeDiff } from "./agent-diff.ts";

const repo = path.resolve(import.meta.dirname, "..");

function stop(message: string): never {
  console.error(message);
  process.exit(2);
}

function git(args: string[], env = process.env): string {
  const result = spawnSync("git", args, {
    cwd: repo,
    env,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(result.error?.message ?? result.stderr);
  }
  return result.stdout;
}

/**
 * Stages the whole working tree in a throwaway index, which is how untracked
 * files get into the diff without the repo's own index being touched.
 */
function diffSince(base: string): string {
  const scratch = mkdtempSync(path.join(tmpdir(), "agent-diff-index-"));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(scratch, "index") };
  try {
    git(["read-tree", "HEAD"], env);
    git(["add", "--all"], env);
    // Every option that the caller's git config could otherwise change.
    return git(
      [
        "-c",
        "core.quotePath=false",
        "diff",
        "--cached",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--no-relative",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        // Whole files as context, which `judgeDiff` relies on.
        "--unified=1000000",
        base,
      ],
      env,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// pnpm may pass a `--` through; it is not an argument here.
const [base, app, ...rest] = process.argv
  .slice(2)
  .filter((arg) => arg !== "--");
if (!base || !app || rest.length > 0) {
  stop("Usage: pnpm run check:agent-diff <base-ref> <app>");
}
// A mistyped app would otherwise have nothing to break rule 3 with.
if (
  /[/\\]/.test(app) ||
  !existsSync(path.join(repo, "apps", app, "package.json"))
) {
  stop(`Unknown app "${app}": there is no apps/${app}/package.json.`);
}

let verdict: ReturnType<typeof judgeDiff>;
try {
  git(["rev-parse", "--verify", "--quiet", `${base}^{commit}`]);
} catch {
  stop(`Unknown base ref "${base}".`);
}
try {
  verdict = judgeDiff(diffSince(base), app);
} catch (error) {
  stop(`Could not read the diff: ${(error as Error).message}`);
}
console.log(formatVerdict(verdict));
process.exitCode = verdict.pass ? 0 : 1;
