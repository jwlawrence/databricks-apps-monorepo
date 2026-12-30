/** Which marks keep `deploy:app` from shipping a build. */
import { describe, expect, it } from "vitest";
import { marksAgainst } from "../scripts/deploy-guard.ts";
import type { Mark } from "../scripts/marks.ts";

const mark = (originId: string, buildHash?: string, commit?: string): Mark => ({
  originId,
  buildHash,
  commit,
  markedAt: "2026-01-03T10:00:00.000Z",
});
const ids = (marks: Mark[]) => marks.map((each) => each.originId);

describe("the marks against a new build", () => {
  it.each<[string, Mark[], string[]]>([
    ["no marks", [], []],
    ["a mark with its hash", [mark("a1", "new", "c1")], ["a1"]],
    ["its hash under another commit", [mark("a1", "new", "c2")], ["a1"]],
    ["its commit with another hash", [mark("a1", "other", "c1")], []],
    ["a mark with no hash", [mark("a1", undefined, "c1")], []],
    [
      "several marks with its hash",
      [mark("a1", "new"), mark("a2", "other"), mark("a3", "new")],
      ["a1", "a3"],
    ],
  ])("given %s", (_, marks, expected) => {
    expect(ids(marksAgainst("new", marks))).toEqual(expected);
  });
});

describe("the marks against a build with no hash", () => {
  it("are none, a mark with no hash included", () => {
    expect(marksAgainst(undefined, [mark("a1"), mark("a2", "new")])).toEqual(
      [],
    );
  });
});
