import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@databricks/appkit-ui/react";
import { getHarvestRows, type HarvestRow } from "@orchard/data";
import {
  AppHeader,
  SortableTable,
  type SortableTableColumn,
} from "@orchard/ui";

const rows = getHarvestRows();

const columns: SortableTableColumn<HarvestRow>[] = [
  { key: "id", header: "Lot" },
  { key: "variety", header: "Variety" },
  { key: "pickedOn", header: "Picked on" },
  { key: "crates", header: "Crates", align: "right" },
  {
    key: "sweetness",
    header: "Sweetness (Brix)",
    align: "right",
    format: (row) => row.sweetness.toFixed(1),
  },
  { key: "organic", header: "Organic" },
];

export default function App() {
  return (
    <div className="min-h-screen">
      <AppHeader title="cider-tally" />
      <main className="mx-auto max-w-4xl p-4 md:p-6">
        <Card>
          <CardHeader>
            <CardTitle>{rows.length} harvest lots</CardTitle>
          </CardHeader>
          <CardContent>
            <SortableTable
              rows={rows}
              columns={columns}
              getRowKey={(row) => row.id}
              caption="Harvest lots. Select a column heading to sort by it."
            />
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
