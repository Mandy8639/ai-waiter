import { byTableNumber } from "@/lib/tables/bulk-core";
import { notFound } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ReservationForm } from "@/components/reservations/reservation-form";
import { createClient } from "@/lib/supabase/server";
import { requireCurrentRestaurant } from "@/lib/restaurants/require-current-restaurant";
import {
  rescheduleReservation,
  updateReservationDetails,
} from "@/lib/reservations/actions";
import { RescheduleForm } from "@/components/reservations/reschedule-form";
import { utcToZonedWallClock } from "@/lib/reservations/timezone";

export const metadata = {
  title: "Edit reservation — Tableside",
};

export default async function EditReservationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { restaurant } = await requireCurrentRestaurant();
  const supabase = await createClient();

  const { data: reservation } = await supabase
    .from("reservations")
    .select(
      "id, customer_name, customer_phone, customer_email, party_size, notes, status, table_id, reservation_time",
    )
    .eq("id", id)
    .eq("restaurant_id", restaurant.id)
    .maybeSingle();

  if (!reservation) {
    notFound();
  }

  // Moving a booking (20261210090000): upcoming bookings and requests only.
  const movable =
    reservation.status === "confirmed" || reservation.status === "pending";
  const { data: tables } =
    movable && reservation.status === "confirmed"
      ? await supabase
          .from("tables")
          .select(
            "id, table_number, display_name, kind" as "id, table_number, display_name",
          )
          .eq("restaurant_id", restaurant.id)
          .eq("is_active", true)
      : { data: null };

  tables?.sort(byTableNumber);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        Edit reservation
      </h1>
      {movable && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Move booking</CardTitle>
          </CardHeader>
          <CardContent>
            <RescheduleForm
              action={rescheduleReservation.bind(
                null,
                restaurant.id,
                reservation.id,
              )}
              tables={
                tables
                  ? tables
                      .filter(
                        (t) => (t as { kind?: string }).kind !== "counter",
                      )
                      .map((t) => ({
                        id: t.id,
                        label: t.display_name || `Table ${t.table_number}`,
                      }))
                  : undefined
              }
              currentTableId={reservation.table_id}
              currentTime={
                utcToZonedWallClock(
                  reservation.reservation_time,
                  restaurant.timezone,
                ) ?? ""
              }
              timeZone={restaurant.timezone}
            />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Customer details</CardTitle>
        </CardHeader>
        <CardContent>
          <ReservationForm
            action={updateReservationDetails.bind(
              null,
              restaurant.id,
              reservation.id,
            )}
            defaultValues={{
              customerName: reservation.customer_name,
              customerPhone: reservation.customer_phone,
              customerEmail: reservation.customer_email ?? undefined,
              partySize: reservation.party_size,
              notes: reservation.notes ?? undefined,
            }}
            submitLabel="Save changes"
          />
        </CardContent>
      </Card>
    </div>
  );
}
