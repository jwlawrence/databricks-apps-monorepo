/** The decisions about marks that need no workspace. */
import { describe, expect, it } from "vitest";
import type { BuildInfo } from "../scripts/build-info.ts";
import {
  formatMarks,
  type Mark,
  parseMarks,
  withMark,
  withoutMark,
} from "../scripts/marks.ts";
import { isBad, markFor } from "../scripts/rollback.ts";
import { deployment } from "./stand-in/fixture.ts";

const APP = "sample-app";
const NOW = "2026-01-05T10:00:00Z";
const HASH = "f".repeat(64);
const build = (commit: string): BuildInfo => ({
  commit,
  dirty: false,
  buildHash: HASH,
  builtAt: NOW,
});

const a = deployment(APP, "a", "2026-01-01T10:00:00Z");
const b = deployment(APP, "b", "2026-01-02T10:00:00Z", { copies: "a" });
const c = deployment(APP, "c", "2026-01-03T10:00:00Z", { copies: "b" });
const d = deployment(APP, "d", "2026-01-04T10:00:00Z");
const history = [a, b, c, d];

const mark: Mark = {
  originId: "a",
  commit: "abc1234",
  buildHash: HASH,
  markedAt: NOW,
};

describe("a marks file", () => {
  it.each([
    ["that is missing", undefined, []],
    ["with no marks", '{ "version": 1, "marks": [] }', []],
    ["with a mark", formatMarks([mark]), [mark]],
    [
      "with a mark that has no commit or hash",
      formatMarks([{ originId: "a", markedAt: NOW }]),
      [{ originId: "a", markedAt: NOW }],
    ],
  ])("%s is read", (_, text, marks) => {
    expect(parseMarks(text)).toEqual(marks);
  });

  const holding = (value: unknown) =>
    JSON.stringify({ version: 1, marks: [value] });
  it.each([
    "",
    "  \n",
    "not json",
    "null",
    "[]",
    "{}",
    '{ "marks": [] }',
    '{ "version": 2, "marks": [] }',
    '{ "version": 1, "marks": {} }',
    holding(null),
    holding("a"),
    holding({ markedAt: NOW }),
    holding({ originId: "", markedAt: NOW }),
    holding({ originId: "a" }),
    holding({ ...mark, commit: 1 }),
    holding({ ...mark, buildHash: null }),
    holding({ ...mark, buildHash: "" }),
    holding({ ...mark, buildHash: "abc123" }),
    holding({ ...mark, buildHash: "G".repeat(64) }),
  ])("holding %j is refused", (text) => {
    expect(() => parseMarks(text)).toThrow(/^It (is not|does not)/);
  });

  it("is not quoted when it is refused", () => {
    expect(() => parseMarks("secret")).not.toThrow(/secret/);
  });
});

describe("whether a deployment is bad", () => {
  it.each([
    ["its original build is marked", c, "a", true],
    ["it is the marked original build", a, "a", true],
    ["another build is marked", d, "a", false],
    ["only a copy of its build is named", a, "b", false],
  ])("when %s", (_, of, originId, bad) => {
    const marks = [{ originId, markedAt: NOW }];
    expect(isBad(of, history, marks, new Map())).toBe(bad);
  });

  it("holds when the original build has dropped out of the history", () => {
    expect(isBad(b, [b, d], [mark], new Map())).toBe(true);
  });

  it.each([
    ["its own snapshot", "d"],
    ["the snapshot of its origin", "a"],
  ])("holds when %s has the hash of a mark", (_, id) => {
    const of = id === "a" ? c : d;
    const marks = [{ ...mark, originId: "gone" }];
    const builds = new Map([[id, build("abc1234")]]);
    expect(isBad(of, history, marks, builds)).toBe(true);
    expect(isBad(of, history, marks, new Map())).toBe(false);
  });
});

describe("marking and unmarking through a rollback deployment", () => {
  const builds = new Map([["a", build("abc1234")]]);

  it("marks the origin, with what its snapshot says", () => {
    expect(markFor(c, history, builds, NOW)).toEqual(mark);
  });

  it("takes the copy's build info when the origin has dropped out", () => {
    const copy = new Map([["b", build("abc1234")]]);
    expect(markFor(b, [b, d], copy, NOW)).toEqual(mark);
  });

  it("has no commit or hash without build info", () => {
    expect(markFor(d, history, builds, NOW)).toEqual({
      originId: "d",
      markedAt: NOW,
    });
  });

  it("records no commit where the build did not know it", () => {
    const unknown = new Map([["a", build("unknown")]]);
    expect(markFor(a, history, unknown, NOW).commit).toBeUndefined();
  });

  const other: Mark = { originId: "d", markedAt: NOW };

  it("replaces the mark of an origin, keeping what can no longer be read", () => {
    const later = { originId: "a", markedAt: "2026-01-06T10:00:00Z" };
    expect(withMark([mark, other], later)).toEqual([
      other,
      { ...mark, markedAt: later.markedAt },
    ]);
  });

  it("removes only the mark of the origin", () => {
    const { originId } = markFor(c, history, builds, NOW);
    expect(withoutMark([mark, other], originId)).toEqual([other]);
    expect(withoutMark([other], originId)).toEqual([other]);
  });
});
