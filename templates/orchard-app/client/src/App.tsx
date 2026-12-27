import { Card, CardHeader, CardTitle } from "@databricks/appkit-ui/react";
import { getHarvestRows } from "@orchard/data";
import { AppHeader } from "@orchard/ui";

const rows = getHarvestRows();

export default function App() {
  return (
    <div className="min-h-screen">
      <AppHeader title="{{.projectName}}" />
      <main className="mx-auto max-w-2xl p-4 md:p-6">
        <Card>
          <CardHeader>
            <CardTitle>{rows.length} harvest lots</CardTitle>
          </CardHeader>
        </Card>
      </main>
    </div>
  );
}
