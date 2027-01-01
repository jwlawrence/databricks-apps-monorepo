/**
 * Whether a PR leaves releasing to the release PR. A PR that changes a library
 * says what kind of change it is: a library is published from its changesets
 * alone, so a change without one would reach `main` and never be released. So
 * would a change whose changeset a later PR deletes or empties. And every push
 * to `main` publishes the version in each manifest, so only the release PR
 * changes one.
 * `check-changesets.ts` gathers the input.
 */
import type { Library as Published } from "./libraries.ts";

/**
 * What `git diff --name-status --no-renames` can say of a file between two
 * commits: added, modified, deleted, or changed in type (to or from a link).
 */
export const STATUSES = ["A", "M", "D", "T"] as const;

/** A file the PR changes, as that command lists it. */
export interface Change {
  status: (typeof STATUSES)[number];
  /** From the root of the repo. */
  path: string;
}

export interface Changeset {
  /** `.changeset/<name>.md` */
  file: string;
  text: string;
  /** What it said on the base branch, when the PR edits one waiting there. */
  baseText?: string;
}

/** A library as the PR leaves it. */
export interface Library extends Published {
  /** Its version on the base branch; none if no library had its name there. */
  baseVersion: string | undefined;
}

export interface PullRequest {
  headRef: string;
  /** The head branch is in this repo, not in a fork. */
  sameRepo: boolean;
}

export interface Input {
  libraries: Library[];
  changes: Change[];
  /** Those in the PR's tree, its own and the ones waiting on the base branch. */
  changesets: Changeset[];
  pullRequest: PullRequest;
}

export interface Verdict {
  pass: boolean;
  message: string;
}

/** The branch the Changesets action keeps the release PR on. */
const RELEASE_BRANCH = "changeset-release/main";

export const isChangeset = (file: string) =>
  /^\.changeset\/(?!README\.md$)[^/.][^/]*\.md$/.test(file);

/**
 * The packages a changeset names, each with the kind of release it asks for,
 * or nothing when it cannot be read. This takes
 * the form `changeset add` writes, one `"name": kind` to a line, or `{}` for no
 * package, and refuses the rest of what YAML would allow.
 */
function kindsIn(text: string): { name: string; kind: string }[] | undefined {
  // The file opens with the front matter, in whole lines: Changesets takes it
  // from the first `---` it finds anywhere, which words before it can hold.
  const frontMatter =
    /^\s*---[ \t]*\r?\n((?:[^\n]*\n)*?)---[ \t]*(?:\r?\n|$)/.exec(text)?.[1];
  if (frontMatter === undefined) return undefined;
  const names: { name: string; kind: string }[] = [];
  // Braces are the empty changeset, and only by themselves.
  if (frontMatter.trim() === "{}") return names;
  for (const line of frontMatter.split("\n")) {
    if (!line.trim()) continue;
    // Stricter than YAML, to be sure Changesets can read what passes: a name
    // that starts with `@` needs its quotes, and the kind a space before it.
    const release =
      /^(?:(["'])([^"'\s:]+)\1|([A-Za-z0-9][^"'\s:]*)):\s+(major|minor|patch|none)\s*$/.exec(
        line,
      );
    const name = release?.[2] ?? release?.[3];
    const kind = release?.[4];
    if (!name || !kind) return undefined;
    // A name given twice is not YAML, and stops the version run.
    if (names.some((other) => other.name === name)) return undefined;
    names.push({ name, kind });
  }
  return names;
}

/**
 * The libraries a changeset raises the version of. `none` raises nothing:
 * Changesets consumes such a line and leaves the version as it is.
 */
const releasedBy = (text: string) =>
  (kindsIn(text) ?? [])
    .filter(({ kind }) => kind !== "none")
    .map(({ name }) => name);

const isDeletedChangeset = ({ status, path }: Change) =>
  status === "D" && isChangeset(path);

/**
 * The release PR consumes the changesets, so it adds none. A branch name is
 * anyone's to choose, so it must also look like a version run: changesets gone,
 * and nothing in a library but its manifest and changelog.
 */
function isReleasePr(input: Input, libraryChanges: string[]): boolean {
  const { headRef, sameRepo } = input.pullRequest;
  return (
    sameRepo &&
    headRef === RELEASE_BRANCH &&
    input.changes.some(isDeletedChangeset) &&
    libraryChanges.every((path) =>
      /^packages\/[^/]+\/(package\.json|CHANGELOG\.md)$/.test(path),
    )
  );
}

/** Where a new library starts, which the release workflow does not publish. */
export const UNRELEASED = "0.0.0";

/** Versions the release PR did not set, one line for each library. */
function versionProblems(libraries: Library[]): string[] {
  return libraries.flatMap(({ name, version, baseVersion }) => {
    if (version === (baseVersion ?? UNRELEASED)) return [];
    return baseVersion === undefined
      ? `${name} is new here, and starts at ${UNRELEASED}, not ${version}. The release PR gives it its first version.`
      : `${name} goes from ${baseVersion} to ${version}. Only the release PR changes a library's version: put ${baseVersion} back, and add a changeset.`;
  });
}

export function judgeChangesets(input: Input): Verdict {
  const names = input.libraries.map(({ name }) => name);
  const added = new Set(
    input.changes
      .filter(({ status, path }) => status === "A" && isChangeset(path))
      .map(({ path }) => path),
  );

  const problems: string[] = [];
  const named = new Set<string>();
  let noRelease = false;
  for (const { file, text, baseText } of input.changesets) {
    if (!isChangeset(file)) continue;
    const releases = kindsIn(text)?.map(({ name }) => name);
    if (!releases) {
      problems.push(`${file} cannot be read as a changeset.`);
      continue;
    }
    for (const name of releases) {
      if (!names.includes(name)) {
        problems.push(`${file} names ${name}, which is not a library.`);
      }
    }
    // One the PR edits speaks for what it already did, not for this PR.
    if (!added.has(file)) {
      const dropped = releasedBy(baseText ?? "").filter(
        (name) => names.includes(name) && !releasedBy(text).includes(name),
      );
      if (dropped.length > 0) {
        problems.push(
          `${file} no longer releases ${dropped.join(", ")}, so that change would never be released. Put it back: an edit to a changeset keeps every library it releases.`,
        );
      }
      continue;
    }
    if (releases.length === 0) noRelease = true;
    for (const name of releases) named.add(name);
  }

  const changed = input.libraries.filter(({ folder }) =>
    input.changes.some(({ path }) => path.startsWith(`${folder}/`)),
  );
  const libraryChanges = input.changes
    .map(({ path }) => path)
    .filter((path) =>
      changed.some(({ folder }) => path.startsWith(`${folder}/`)),
    );
  const releasePr = isReleasePr(input, libraryChanges);
  // Whatever else the PR adds: an empty changeset does not speak for these.
  if (!releasePr) {
    problems.push(...versionProblems(input.libraries));
    for (const { path } of input.changes.filter(isDeletedChangeset)) {
      problems.push(
        `${path} is deleted, so what it says would never be released. Restore it: only the release PR removes changesets.`,
      );
    }
  }
  if (!noRelease && !releasePr) {
    const missing = changed
      .map(({ name }) => name)
      .filter((name) => !named.has(name));
    if (missing.length > 0) {
      problems.push(
        `Changed without a changeset: ${missing.join(", ")}.`,
        "Add one with `pnpm changeset`, or `pnpm changeset --empty` if no release is needed, and commit it.",
      );
    }
  }

  return problems.length > 0
    ? { pass: false, message: problems.join("\n") }
    : { pass: true, message: "Changesets: nothing missing." };
}
