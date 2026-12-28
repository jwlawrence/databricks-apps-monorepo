import { describe, expect, it } from "vitest";
import { getHarvestRows } from "./index";

describe("getHarvestRows", () => {
  it("returns several rows with the same columns", () => {
    const rows = getHarvestRows();

    expect(rows).toHaveLength(8);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual([
        "crates",
        "id",
        "organic",
        "pickedOn",
        "sweetness",
        "variety",
      ]);
    }
  });

  it("mixes text, date, number and boolean columns", () => {
    for (const row of getHarvestRows()) {
      expect(row).toEqual({
        id: expect.stringMatching(/^LOT-\d{3}$/),
        variety: expect.any(String),
        pickedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        crates: expect.any(Number),
        sweetness: expect.any(Number),
        organic: expect.any(Boolean),
      });
    }
  });

  it("gives each row a unique id", () => {
    const ids = getHarvestRows().map((row) => row.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has values that differ, so sorting a column is visible", () => {
    const rows = getHarvestRows();

    for (const column of [
      "variety",
      "pickedOn",
      "crates",
      "sweetness",
      "organic",
    ] as const) {
      expect(new Set(rows.map((row) => row[column])).size).toBeGreaterThan(1);
    }
  });

  it("is unaffected by a caller that reorders or edits an earlier result", () => {
    const first = getHarvestRows();
    first.reverse();
    const edited = first[0];
    if (edited) {
      edited.crates = -1;
    }

    const second = getHarvestRows();

    expect(second[0]?.id).toBe("LOT-001");
    expect(second.every((row) => row.crates > 0)).toBe(true);
  });
});
