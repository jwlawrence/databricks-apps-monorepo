import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@databricks/appkit-ui/react";
import { getHarvestRows } from "@orchard/data";
import { AppHeader } from "@orchard/ui";

const rows = getHarvestRows();

export default function App() {
  return (
    <div className="min-h-screen">
      <AppHeader title="Harvest board" />
      <main className="mx-auto max-w-2xl p-4 md:p-6">
        <Card>
          <CardHeader>
            <CardTitle>{rows.length} harvest lots</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {rows.map((row) => (
                <li key={row.id}>
                  <span className="text-muted-foreground">{row.id}</span>{" "}
                  {row.variety}, {row.crates} crates
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
