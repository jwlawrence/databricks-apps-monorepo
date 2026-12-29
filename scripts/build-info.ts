/**
 * What tells one build from another: `build-info.json` in a deployable app
 * folder. It goes wherever the folder goes, the platform's snapshots included.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const BUILD_INFO_FILE = "build-info.json";

export interface BuildInfo {
  /** The commit the checkout was on, or `unknown` without a git checkout. */
  commit: string;
  /** Whether the working tree differed from that commit. */
  dirty: boolean;
  /** `buildHash` of the folder. */
  buildHash: string;
  builtAt: string;
}

/**
 * Whether `value` is a build hash as `buildHash` makes one. Anything else in a
 * build info or a mark is damage: it would match no hash, and so hide a build
 * that is marked bad.
 */
export const isBuildHash = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

/** The `build-info.json` of a snapshot, or nothing if it is not one. */
export function parseBuildInfo(text: string): BuildInfo | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const { commit, dirty, buildHash, builtAt } = (value ??
    {}) as Partial<BuildInfo>;
  return typeof commit === "string" &&
    typeof dirty === "boolean" &&
    isBuildHash(buildHash) &&
    typeof builtAt === "string"
    ? { commit, dirty, buildHash, builtAt }
    : undefined;
}

/**
 * A hash over the path and contents of every file in `folder`, except its
 * `build-info.json`, so that the commit and the build time do not change it.
 */
export function buildHash(folder: string): string {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(folder, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/"),
    )
    .filter((file) => file !== BUILD_INFO_FILE)
    // By code unit, which no locale changes.
    .sort();

  const hash = createHash("sha256");
  for (const file of files) {
    const content = readFileSync(path.join(folder, file));
    // The length ends each entry, so no file's content can pass for the next
    // one's path.
    hash.update(`${file}\0${content.length}\0`).update(content);
  }
  return hash.digest("hex");
}

/**
 * Where the checkout at `repo` stands. Without one, or without git, the commit
 * is `unknown` and nothing is said to be dirty. A checkout in a folder above
 * `repo` is someone else's and does not count.
 */
export function gitState(repo: string): Pick<BuildInfo, "commit" | "dirty"> {
  const unknown = { commit: "unknown", dirty: false };
  const git = (...args: string[]) => {
    const result = spawnSync("git", args, {
      cwd: repo,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    return result.status === 0 ? result.stdout.trim() : undefined;
  };

  // Empty only at the top of a working tree.
  if (git("rev-parse", "--show-prefix") !== "") return unknown;
  const commit = git("rev-parse", "HEAD");
  // Named, so that a user's git config cannot hide untracked files.
  const changes = git("status", "--porcelain", "--untracked-files=normal");
  if (!commit || changes === undefined) return unknown;
  return { commit, dirty: changes !== "" };
}
