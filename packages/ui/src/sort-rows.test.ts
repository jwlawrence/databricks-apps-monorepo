import { describe, expect, it } from "vitest";
import { sortRows } from "./sort-rows.ts";

const rows = [
  { id: "a", lot: "Lot 10", bins: 10, ripe: true },
  { id: "b", lot: "Lot 2", bins: 2, ripe: false },
  { id: "c", lot: "Lot 1", bins: 33, ripe: true },
];
const ids = (sorted: readonly { id: string }[]) =>
  sorted.map((row) => row.id).join("");

describe("how the sortable table orders its rows", () => {
  it.each([
    // By size: as text, 10 would come before 2.
    ["bins", "ascending", "bac"],
    ["bins", "descending", "cab"],
    // In reading order: "Lot 2" before "Lot 10".
    ["lot", "ascending", "cba"],
    ["lot", "descending", "abc"],
    // False before true.
    ["ripe", "ascending", "bac"],
    ["ripe", "descending", "acb"],
  ] as const)("by %s, %s", (key, direction, order) => {
    expect(ids(sortRows(rows, { key, direction }))).toBe(order);
  });

  it.each(["ascending", "descending"] as const)(
    "keeps the given order of equal values, %s",
    (direction) => {
      const tied = ["x", "y", "z"].map((id) => ({ id, bins: 4 }));
      expect(ids(sortRows(tied, { key: "bins", direction }))).toBe("xyz");
    },
  );

  it.each([
    ["ascending", "ba"],
    ["descending", "ab"],
  ] as const)("keeps empty cells last, %s", (direction, filled) => {
    const gaps = [
      { id: "n", bins: null },
      { id: "a", bins: 9 },
      { id: "u", bins: undefined },
      { id: "b", bins: 1 },
    ];
    expect(ids(sortRows(gaps, { key: "bins", direction }))).toBe(`${filled}nu`);
  });

  it("leaves the rows it was given as they were", () => {
    sortRows(rows, { key: "bins", direction: "ascending" });
    expect(ids(rows)).toBe("abc");
  });
});
