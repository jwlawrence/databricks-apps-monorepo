/**
 * The marks of one app as they are filed, and the changes made to them. A mark
 * says that an original build is bad. Nothing here needs a workspace.
 */

import { isBuildHash } from "./build-info.ts";

export interface Mark {
  /** The deployment id of the original build. */
  originId: string;
  /** The commit and build hash of that build, where its snapshot had them. */
  commit?: string;
  buildHash?: string;
  markedAt: string;
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value !== "";
const isTextIfThere = (value: unknown): value is string | undefined =>
  value === undefined || isText(value);

/**
 * The marks in the text of a marks file, or none where there is no file. It
 * throws for anything else than a marks file, without quoting what it read.
 */
export function parseMarks(text: string | undefined): Mark[] {
  if (text === undefined) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("It is not JSON.");
  }
  const wrongShape = (): never => {
    throw new Error("It does not have the shape of a marks file.");
  };
  const { version, marks } = (value ?? {}) as {
    version?: unknown;
    marks?: unknown;
  };
  if (version !== 1 || !Array.isArray(marks)) return wrongShape();
  return marks.map((mark) => {
    const { originId, commit, buildHash, markedAt } = (mark ??
      {}) as Partial<Mark>;
    return isText(originId) &&
      isText(markedAt) &&
      isTextIfThere(commit) &&
      (buildHash === undefined || isBuildHash(buildHash))
      ? { originId, commit, buildHash, markedAt }
      : wrongShape();
  });
}

/** The text of the marks file that holds `marks`. */
export const formatMarks = (marks: Mark[]) =>
  `${JSON.stringify({ version: 1, marks }, null, 2)}\n`;

/**
 * `marks` with `mark`, in place of any for the same origin. A commit or build
 * hash that was recorded and can no longer be read is kept.
 */
export function withMark(marks: Mark[], mark: Mark): Mark[] {
  const before = marks.find((each) => each.originId === mark.originId);
  return [
    ...withoutMark(marks, mark.originId),
    {
      ...mark,
      commit: mark.commit ?? before?.commit,
      buildHash: mark.buildHash ?? before?.buildHash,
    },
  ];
}

export const withoutMark = (marks: Mark[], originId: string) =>
  marks.filter((mark) => mark.originId !== originId);
