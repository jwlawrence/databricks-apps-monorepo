/**
 * `pnpm run check:changesets <base-ref>` fails when a library changed since the
 * base ref without a changeset saying so. It judges commits only: what is not
 * committed is not in a PR. Exit status: 0 pass, 1 fail, 2 nothing judged.
 *
 * The release PR is exempt (see `changesets.ts`). It is known from the head
 * branch and repo of the PR, which the checks workflow passes in PR_HEAD_REF
 * and PR_HEAD_REPO, beside the GITHUB_REPOSITORY that every run has.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  type Change,
  isChangeset,
  judgeChangesets,
  type Library,
} from "./changesets.ts";

const repo = path.resolve(import.meta.dirname, "..");

function stop(message: string): never {
  console.error(message);
  process.exit(2);
}

function git(...args: string[]): string {
  const result = spawnSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    stop(`git ${args[0]} failed: ${result.error?.message ?? result.stderr}`);
  }
  return result.stdout;
}

/** The packages that are published: those in `packages/` not marked private. */
function libraries(): Library[] {
  return readdirSync(path.join(repo, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const folder = `packages/${entry.name}`;
      const file = path.join(repo, folder, "package.json");
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        return [];
      }
      const manifest = JSON.parse(text);
      return manifest.private ? [] : [{ name: manifest.name, folder }];
    });
}

/** What the commits of this branch change, since it left `base`. */
function changesSince(base: string): Change[] {
  const fields = git(
    "diff",
    "--name-status",
    "--no-renames",
    "--no-relative",
    "-z",
    `${base}...HEAD`,
  ).split("\0");
  const changes: Change[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    changes.push({
      status: fields[i] as string,
      path: fields[i + 1] as string,
    });
  }
  return changes;
}

// pnpm may pass a `--` through; it is not an argument here.
const [base, ...rest] = process.argv.slice(2).filter((arg) => arg !== "--");
if (!base || rest.length > 0) {
  stop("Usage: pnpm run check:changesets <base-ref>");
}

const changes = changesSince(base);
const verdict = judgeChangesets({
  libraries: libraries(),
  changes,
  changesets: changes
    .filter(({ status, path }) => status !== "D" && isChangeset(path))
    .map(({ path: file }) => ({ file, text: git("show", `HEAD:${file}`) })),
  pullRequest: {
    headRef: process.env.PR_HEAD_REF ?? "",
    sameRepo:
      !!process.env.PR_HEAD_REPO &&
      process.env.PR_HEAD_REPO === process.env.GITHUB_REPOSITORY,
  },
});
console.log(verdict.message);
process.exitCode = verdict.pass ? 0 : 1;
