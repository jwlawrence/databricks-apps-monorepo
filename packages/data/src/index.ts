/** One lot of fruit picked at a made-up orchard. */
export interface HarvestRow {
  id: string;
  variety: string;
  /** ISO 8601 calendar date, so a row survives JSON unchanged. */
  pickedOn: string;
  crates: number;
  /** Sugar content in degrees Brix. */
  sweetness: number;
  organic: boolean;
}

const rows: readonly Readonly<HarvestRow>[] = [
  {
    id: "LOT-001",
    variety: "Amber Crisp",
    pickedOn: "2026-09-02",
    crates: 42,
    sweetness: 13.8,
    organic: true,
  },
  {
    id: "LOT-002",
    variety: "Juniper Gold",
    pickedOn: "2026-09-05",
    crates: 17,
    sweetness: 12.1,
    organic: false,
  },
  {
    id: "LOT-003",
    variety: "Red Lantern",
    pickedOn: "2026-09-11",
    crates: 63,
    sweetness: 14.6,
    organic: false,
  },
  {
    id: "LOT-004",
    variety: "Meadow Tart",
    pickedOn: "2026-09-14",
    crates: 8,
    sweetness: 10.9,
    organic: true,
  },
  {
    id: "LOT-005",
    variety: "Harbor Russet",
    pickedOn: "2026-09-19",
    crates: 29,
    sweetness: 15.2,
    organic: false,
  },
  {
    id: "LOT-006",
    variety: "Copper Belle",
    pickedOn: "2026-09-23",
    crates: 51,
    sweetness: 13.0,
    organic: true,
  },
  {
    id: "LOT-007",
    variety: "Frost Pippin",
    pickedOn: "2026-10-01",
    crates: 36,
    sweetness: 11.7,
    organic: false,
  },
  {
    id: "LOT-008",
    variety: "Quill Sweet",
    pickedOn: "2026-10-04",
    crates: 74,
    sweetness: 16.3,
    organic: true,
  },
];

/** Hard-coded rows. No network and no Databricks data services. */
export function getHarvestRows(): HarvestRow[] {
  return rows.map((row) => ({ ...row }));
}
