/**
 * `pnpm run check:changesets <base-ref>` fails when a library changed since the
 * base ref without a changeset saying so, when a changeset was deleted or no
 * longer names a library it named, or when a library's version changed (see `changesets.ts`). It judges commits only:
 * what is not committed is not in a PR. Exit status: 0 pass, 1 fail, 2 nothing
 * judged.
 *
 * The release PR is exempt (see `changesets.ts`). It is known from the head
 * branch and repo of the PR, which the checks workflow passes in PR_HEAD_REF
 * and PR_HEAD_REPO, beside the GITHUB_REPOSITORY that every run has.
 */
import { spawnSync } from "node:child_process";
import {
  type Change,
  isChangeset,
  judgeChangesets,
  type Library,
  STATUSES,
} from "./changesets.ts";
import { repo } from "./cli.ts";
import { libraryFrom } from "./libraries.ts";

// Not `fail` of `cli.ts`, which exits 1: here that means the PR was judged.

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

const isStatus = (text: string | undefined): text is Change["status"] =>
  STATUSES.some((status) => status === text);

/** The libraries in a commit, as `libraries.ts` would list them there. */
function librariesAt(commit: string) {
  return git("ls-tree", "-r", "--name-only", "-z", commit, "--", "packages")
    .split("\0")
    .flatMap((file) => {
      const folder = /^(packages\/[^/]+)\/package\.json$/.exec(file)?.[1];
      if (!folder) return [];
      return libraryFrom(folder, git("show", `${commit}:${file}`)) ?? [];
    });
}

/** The PR's libraries, each with the version it had at `fork`, where the PR began. */
function libraries(fork: string): Library[] {
  // By name, which is what the registry knows it by: a folder may move.
  const before = new Map(
    librariesAt(fork).map(({ name, version }) => [name, version]),
  );
  return librariesAt("HEAD").map((library) => ({
    ...library,
    baseVersion: before.get(library.name),
  }));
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
    const [status, path] = fields.slice(i, i + 2);
    if (!isStatus(status) || path === undefined) {
      stop(`git diff listed a change that cannot be read: ${status} ${path}`);
    }
    changes.push({ status, path });
  }
  return changes;
}

// pnpm may pass a `--` through; it is not an argument here.
const [base, ...rest] = process.argv.slice(2).filter((arg) => arg !== "--");
if (!base || rest.length > 0) {
  stop("Usage: pnpm run check:changesets <base-ref>");
}

const fork = git("merge-base", base, "HEAD").trim();
const changes = changesSince(base);
const verdict = judgeChangesets({
  libraries: libraries(fork),
  changes,
  changesets: changes
    .filter(({ status, path }) => status !== "D" && isChangeset(path))
    .map(({ status, path: file }) => ({
      file,
      text: git("show", `HEAD:${file}`),
      // Added, it was not there. Otherwise, what it said where the PR began.
      ...(status !== "A" && { baseText: git("show", `${fork}:${file}`) }),
    })),
  pullRequest: {
    headRef: process.env.PR_HEAD_REF ?? "",
    sameRepo:
      !!process.env.PR_HEAD_REPO &&
      process.env.PR_HEAD_REPO === process.env.GITHUB_REPOSITORY,
  },
});
console.log(verdict.message);
process.exitCode = verdict.pass ? 0 : 1;
