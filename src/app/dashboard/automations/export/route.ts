import { NextResponse } from "next/server";
import { requireCurrentRestaurant } from "@/lib/restaurants/require-current-restaurant";
import { getGuestBook } from "@/lib/guests/capture-queries";
import { birthdayLabel } from "@/lib/guests/capture-core";
import { toCsv } from "@/lib/reports/csv";

/**
 * The Guest Book as CSV, for the marketing that happens outside this
 * app. A route handler rather than a server action, for the same
 * reason as the reports export: the browser has to receive a file.
 *
 * The whole book, not the page's search: an export that quietly
 * inherited a half-typed search term would hand someone a partial list
 * that looks complete. The list itself comes from getGuestBook(), whose
 * rows RLS has already scoped to this restaurant's owners and managers;
 * the role check here turns a wrong-role visit into a clean 404, as
 * the reports export does.
 */
export async function GET() {
  const { restaurant } = await requireCurrentRestaurant();

  if (restaurant.role !== "owner" && restaurant.role !== "manager") {
    return new NextResponse("Not found", { status: 404 });
  }

  const guests = await getGuestBook(restaurant.id, "");
  const csv = toCsv(
    ["Name", "Phone", "Email", "Birthday", "Visits", "Points", "Last visit"],
    guests.map((guest) => [
      guest.name,
      guest.phoneE164,
      guest.email ?? "",
      birthdayLabel(guest.birthdayMd) ?? "",
      guest.visitCount,
      guest.points,
      guest.lastVisitAt.slice(0, 10),
    ]),
  );

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="guest-book.csv"',
    },
  });
}
