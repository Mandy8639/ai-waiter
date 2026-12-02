import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, Gift, Search, Star, Trophy } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AutomationToggle } from "@/components/dashboard/automation-toggle";
import { RewardsSettingsForm } from "@/components/dashboard/rewards-settings-form";
import { requireCurrentRestaurant } from "@/lib/restaurants/require-current-restaurant";
import { setGuestCaptureEnabled } from "@/lib/guests/capture-actions";
import { setGuestRewardsEnabled } from "@/lib/guests/reward-actions";
import {
  getGuestBook,
  getGuestCaptureStats,
} from "@/lib/guests/capture-queries";
import {
  getGuestRewardStats,
  getRewardMenuOptions,
} from "@/lib/guests/reward-queries";
import { birthdayLabel } from "@/lib/guests/capture-core";
import { cn } from "@/lib/utils";

export const metadata = {
  title: "Automations — Tableside",
};

/**
 * Growth Suite: the one place for the automations that run between
 * visits. Batch 1 ships the hub, guest capture with its Guest Book,
 * and the welcome reward with loyalty points. The reviews card is
 * shown as what it is (next in this batch), with no switch and no
 * numbers, rather than left invisible until it exists: an owner
 * planning around it should be able to see what's coming, and a card
 * that pretends to work would be worse than an honest placeholder.
 *
 * Owners and managers only, matching the Guest Book's RLS: the list
 * below is guests' names and phone numbers.
 */
export default async function AutomationsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { restaurant } = await requireCurrentRestaurant();
  if (restaurant.role !== "owner" && restaurant.role !== "manager") {
    notFound();
  }

  const params = await searchParams;
  const search = params.q ?? "";

  const [stats, guests, rewardStats, rewardOptions] = await Promise.all([
    getGuestCaptureStats(restaurant.id),
    getGuestBook(restaurant.id, search),
    getGuestRewardStats(restaurant.id),
    getRewardMenuOptions(restaurant.id),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="type-heading">Automations</h1>
        <p className="type-body-sm text-muted-foreground">
          The work Tableside does between visits, so a first-time guest has a
          reason to come back. Each automation is switched on or off here, and
          its numbers are the real ones from your own guests.
        </p>
      </div>

      {/* A1 — guest capture + Guest Book (live in this batch). */}
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-full"
              >
                <Gift className="size-5" />
              </span>
              <div className="flex flex-col gap-0.5">
                <h2 className="type-dish">Guest capture &amp; Guest Book</h2>
                <p className="type-body-sm text-muted-foreground">
                  Diners are offered a free appetizer on their next visit in
                  exchange for their name, phone, email and birthday. Nothing
                  about the menu or ordering waits on it, and a guest is only
                  ever texted or emailed if they ticked the box saying so.
                </p>
              </div>
            </div>
            <AutomationToggle
              action={setGuestCaptureEnabled.bind(null, restaurant.id)}
              enabled={stats.captureEnabled}
              label="Guest capture"
            />
          </div>

          <div className="flex flex-wrap gap-x-8 gap-y-2">
            <p className="type-body-sm">
              <span className="font-semibold">{stats.guestsCaptured}</span>{" "}
              <span className="text-muted-foreground">guests captured</span>
            </p>
            <p className="type-body-sm">
              <span className="font-semibold">{stats.totalVisits}</span>{" "}
              <span className="text-muted-foreground">visits recorded</span>
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="type-label">Guest Book</h3>
              <div className="flex items-center gap-2">
                <form
                  action="/dashboard/automations"
                  method="get"
                  role="search"
                  className="flex items-center gap-2"
                >
                  <Input
                    name="q"
                    defaultValue={search}
                    placeholder="Search name, phone or email"
                    aria-label="Search the Guest Book"
                    className="w-56"
                  />
                  <button
                    type="submit"
                    className={cn(buttonVariants({ variant: "outline" }))}
                  >
                    <Search className="size-4" aria-hidden="true" />
                    Search
                  </button>
                </form>
                <Link
                  href="/dashboard/automations/export"
                  className={cn(buttonVariants({ variant: "outline" }))}
                >
                  <Download className="size-4" aria-hidden="true" />
                  Export CSV
                </Link>
              </div>
            </div>

            {guests.length === 0 ? (
              <p className="type-body-sm text-muted-foreground">
                {search
                  ? "No guests match that search."
                  : "No guests yet. When a diner takes the free-appetizer offer on your menu, they'll appear here."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-muted-foreground border-b text-left">
                      <th className="py-2 pr-4 font-medium">Guest</th>
                      <th className="py-2 pr-4 font-medium">Phone</th>
                      <th className="py-2 pr-4 font-medium">Email</th>
                      <th className="py-2 pr-4 font-medium">Birthday</th>
                      <th className="py-2 pr-4 font-medium">Visits</th>
                      <th className="py-2 pr-4 font-medium">Points</th>
                      <th className="py-2 font-medium">Last visit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {guests.map((guest) => (
                      <tr
                        key={`${guest.phoneE164}-${guest.firstSeenAt}`}
                        className="border-b last:border-0"
                      >
                        <td className="py-2 pr-4 font-medium">{guest.name}</td>
                        <td className="py-2 pr-4">{guest.phoneE164}</td>
                        <td className="py-2 pr-4">{guest.email ?? "—"}</td>
                        <td className="py-2 pr-4">
                          {birthdayLabel(guest.birthdayMd) ?? "—"}
                        </td>
                        <td className="py-2 pr-4">{guest.visitCount}</td>
                        <td className="py-2 pr-4">{guest.points}</td>
                        <td className="py-2">
                          {new Date(guest.lastVisitAt).toLocaleDateString(
                            "en-US",
                            {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            },
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* A2 — welcome reward & loyalty points (live in this batch). */}
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-full"
              >
                <Trophy className="size-5" />
              </span>
              <div className="flex flex-col gap-0.5">
                <h2 className="type-dish">
                  Welcome reward &amp; loyalty points
                </h2>
                <p className="type-body-sm text-muted-foreground">
                  When a guest leaves their details (above), they get a code for
                  the free item below — good once, for 14 days — and points for
                  every dollar their served orders come to. The code is entered
                  in the cart on the next visit and comes off that order; points
                  show in the Guest Book and on the guest&apos;s own cart.
                </p>
              </div>
            </div>
            <AutomationToggle
              action={setGuestRewardsEnabled.bind(null, restaurant.id)}
              enabled={rewardStats.rewardsEnabled}
              label="Welcome reward"
            />
          </div>

          <div className="flex flex-wrap gap-x-8 gap-y-2">
            <p className="type-body-sm">
              <span className="font-semibold">{rewardStats.codesIssued}</span>{" "}
              <span className="text-muted-foreground">codes issued</span>
            </p>
            <p className="type-body-sm">
              <span className="font-semibold">{rewardStats.codesRedeemed}</span>{" "}
              <span className="text-muted-foreground">codes redeemed</span>
            </p>
            <p className="type-body-sm">
              <span className="font-semibold">{rewardStats.pointsGiven}</span>{" "}
              <span className="text-muted-foreground">points given</span>
            </p>
          </div>

          {!rewardStats.configured && (
            <p className="type-body-sm text-muted-foreground">
              Needs setup: pick the free dish or category below — until then,
              guests are captured but no code is issued.
            </p>
          )}
          {!rewardStats.emailConfigured && (
            <p className="type-body-sm text-muted-foreground">
              Email delivery needs setup: codes are shown on the guest&apos;s
              screen at capture, but this server has no email configured
              (RESEND_API_KEY), so no copy is emailed.
            </p>
          )}

          <RewardsSettingsForm
            restaurantId={restaurant.id}
            stats={rewardStats}
            options={rewardOptions}
            currency={rewardOptions.currency}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex items-start gap-3 pt-6">
          <span
            aria-hidden="true"
            className="bg-muted text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-full"
          >
            <Star className="size-5" />
          </span>
          <div className="flex flex-col gap-0.5">
            <h2 className="type-dish">Reviews &amp; recovery</h2>
            <p className="type-body-sm text-muted-foreground">
              Also in this batch: after a visit, happy guests are asked for a
              Google review, and an unhappy guest reaches you first — with a
              drafted apology — instead of going public.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
