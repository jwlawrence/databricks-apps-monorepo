/** The order of the sortable table's rows. No React, so it is tested as it is. */

/** A cell value the table knows how to order. */
export type SortableValue = string | number | boolean | null | undefined;

export interface Sort<Row> {
  key: Extract<keyof Row, string>;
  direction: "ascending" | "descending";
}

/**
 * Numbers by size, false before true, and strings in reading order ("Lot 2"
 * before "Lot 10"), which also puts ISO dates in calendar order.
 */
function compareValues(a: SortableValue, b: SortableValue): number {
  if (typeof a === "string" && typeof b === "string") {
    return a.localeCompare(b, undefined, { numeric: true });
  }
  return Number(a) - Number(b);
}

export function sortRows<Row extends Record<keyof Row, SortableValue>>(
  rows: readonly Row[],
  { key, direction }: Sort<Row>,
): Row[] {
  const sign = direction === "ascending" ? 1 : -1;
  return [...rows].sort((left, right) => {
    const a: SortableValue = left[key];
    const b: SortableValue = right[key];
    // Empty cells stay at the bottom in both directions.
    if (a == null || b == null) {
      return Number(a == null) - Number(b == null);
    }
    return sign * compareValues(a, b);
  });
}
