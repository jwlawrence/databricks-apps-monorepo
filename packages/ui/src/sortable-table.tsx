import {
  Button,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@databricks/appkit-ui/react";
import { type ReactNode, useState } from "react";

/** A cell value the table knows how to order. */
export type SortableValue = string | number | boolean | null | undefined;

export interface SortableTableColumn<Row> {
  /** The row property this column shows and sorts by. */
  key: Extract<keyof Row, string>;
  /** The column heading. */
  header: string;
  /** How to show a cell. Sorting always uses the row's own value. */
  format?: (row: Row) => ReactNode;
  /** Defaults to "left"; "right" suits numbers. */
  align?: "left" | "right";
}

export interface SortableTableProps<Row> {
  rows: readonly Row[];
  columns: readonly SortableTableColumn<Row>[];
  /** A unique, stable id for each row. */
  getRowKey: (row: Row) => string;
  /** A description shown under the table and read as its name. */
  caption?: string;
}

interface Sort<Row> {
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

function sortRows<Row extends Record<keyof Row, SortableValue>>(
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

function defaultCell(value: SortableValue): ReactNode {
  // React renders nothing for a bare boolean.
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value;
}

/**
 * A table of flat rows that sorts when a column header is clicked, and reverses
 * on the next click. Until then the rows keep the order they were given in.
 */
export function SortableTable<Row extends Record<keyof Row, SortableValue>>({
  rows,
  columns,
  getRowKey,
  caption,
}: SortableTableProps<Row>) {
  const [sort, setSort] = useState<Sort<Row> | null>(null);
  const shown = sort ? sortRows(rows, sort) : rows;

  const sortBy = (key: Sort<Row>["key"]) =>
    setSort((current) => ({
      key,
      direction:
        current?.key === key && current.direction === "ascending"
          ? "descending"
          : "ascending",
    }));

  return (
    <Table>
      {caption && <TableCaption>{caption}</TableCaption>}
      <TableHeader>
        <TableRow>
          {columns.map((column) => {
            const direction =
              sort?.key === column.key ? sort.direction : undefined;
            const right = column.align === "right";
            return (
              <TableHead
                key={column.key}
                aria-sort={direction}
                className={right ? "text-right" : undefined}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={right ? "-mr-3" : "-ml-3"}
                  onClick={() => sortBy(column.key)}
                >
                  {column.header}
                  <span
                    aria-hidden="true"
                    className={direction ? undefined : "text-muted-foreground"}
                  >
                    {direction === "ascending"
                      ? "▲"
                      : direction === "descending"
                        ? "▼"
                        : "⇅"}
                  </span>
                </Button>
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {shown.map((row) => (
          <TableRow key={getRowKey(row)}>
            {columns.map((column) => (
              <TableCell
                key={column.key}
                className={column.align === "right" ? "text-right" : undefined}
              >
                {column.format
                  ? column.format(row)
                  : defaultCell(row[column.key])}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
