import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TableForm } from "@/components/tables/table-form";
import { requireCurrentRestaurant } from "@/lib/restaurants/require-current-restaurant";
import { createTable, createTableRange } from "@/lib/tables/actions";
import { TableRangeForm } from "@/components/tables/table-range-form";

export const metadata = {
  title: "New table — Tableside",
};

export default async function NewTablePage() {
  const { restaurant } = await requireCurrentRestaurant();

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">New table</h1>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Table details</CardTitle>
        </CardHeader>
        <CardContent>
          <TableForm
            action={createTable.bind(null, restaurant.id)}
            submitLabel="Create table"
            pendingLabel="Creating…"
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Or add several at once</CardTitle>
        </CardHeader>
        <CardContent>
          <TableRangeForm action={createTableRange.bind(null, restaurant.id)} />
        </CardContent>
      </Card>
    </div>
  );
}
