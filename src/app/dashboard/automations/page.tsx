import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, Gift, Search, Star, Trophy } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AutomationToggle } from "@/components/dashboard/automation-toggle";
import { RewardsSettingsForm } from "@/components/dashboard/rewards-settings-form";
import { RecoveryAlertCard } from "@/components/dashboard/recovery-alert-card";
import { GoogleReviewLinkForm } from "@/components/settings/google-review-link-form";
import { updateGoogleReviewUrl } from "@/lib/reviews/actions";
import {
  dismissRecoveryAlert,
  redraftRecoveryApology,
  sendRecoveryApology,
  setReviewRequestsEnabled,
} from "@/lib/automations/review-actions";
import {
  getRecentAutomationSends,
  getRecoveryAlerts,
  getReviewAutomationState,
} from "@/lib/automations/review-queries";
import { sendReasonLabel } from "@/lib/automations/review-core";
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

// "Redraft with AI" waits on the free drafting model (up to ~45s).
export const maxDuration = 60;

const SEND_STATUS_LABELS: Record<string, string> = {
  pending: "sending",
  sent: "sent",
  failed: "failed",
  skipped: "not sent",
  held: "on hold",
};

/**
 * Growth Suite: the one place for the automations that run between
 * visits. Batch 1 ships the hub, guest capture with its Guest Book,
 * the welcome reward with loyalty points, and review requests with
 * unhappy-guest recovery. Every number on a card is counted from the
 * rows themselves (sends, alerts, codes) — never an estimate of reviews
 * gained, which Tableside can't see.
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

  const [stats, guests, rewardStats, rewardOptions, reviews, alerts, sendLog] =
    await Promise.all([
      getGuestCaptureStats(restaurant.id),
      getGuestBook(restaurant.id, search),
      getGuestRewardStats(restaurant.id),
      getRewardMenuOptions(restaurant.id),
      getReviewAutomationState(restaurant.id),
      getRecoveryAlerts(restaurant.id),
      getRecentAutomationSends(restaurant.id),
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
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <form
                  action="/dashboard/automations"
                  method="get"
                  role="search"
                  className="flex w-full items-center gap-2 sm:w-auto"
                >
                  <Input
                    name="q"
                    defaultValue={search}
                    placeholder="Search name, phone or email"
                    aria-label="Search the Guest Book"
                    className="min-w-0 flex-1 sm:w-56"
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

      {/* A3 — review requests & unhappy-guest recovery (live in this batch). */}
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-full"
              >
                <Star className="size-5" />
              </span>
              <div className="flex flex-col gap-0.5">
                <h2 className="type-dish">Reviews &amp; recovery</h2>
                <p className="type-body-sm text-muted-foreground">
                  About two hours after a guest&apos;s food is served, guests
                  who left their email and agreed to hear from you get one email
                  asking for a Google review — once per visit, and the same ask
                  whatever they rated. That&apos;s deliberate: asking only happy
                  guests is &ldquo;review gating&rdquo;, which Google&apos;s
                  policy forbids and which can cost a restaurant its reviews. If
                  a guest rated the visit 1–2 stars, you hear first: an alert
                  below with their feedback and a drafted apology, and their
                  review email is held until you send the apology (the ask goes
                  at the end of it) or release the email — or, so a rating never
                  withholds it for good, until 48 hours pass.
                </p>
              </div>
            </div>
            <AutomationToggle
              action={setReviewRequestsEnabled.bind(null, restaurant.id)}
              enabled={reviews.enabled}
              disabled={!reviews.reviewUrl}
              label="Review requests"
            />
          </div>

          <div className="flex flex-wrap gap-x-8 gap-y-2">
            <p className="type-body-sm">
              <span className="font-semibold">{reviews.asksSent}</span>{" "}
              <span className="text-muted-foreground">review asks sent</span>
            </p>
            <p className="type-body-sm">
              <span className="font-semibold">{reviews.alertsRaised}</span>{" "}
              <span className="text-muted-foreground">owner alerts raised</span>
            </p>
            <p className="type-body-sm">
              <span className="font-semibold">{reviews.held}</span>{" "}
              <span className="text-muted-foreground">emails held for you</span>
            </p>
            <p className="type-body-sm">
              <span className="font-semibold">{reviews.notSent}</span>{" "}
              <span className="text-muted-foreground">
                visits not emailed (no address or no consent)
              </span>
            </p>
          </div>

          {!reviews.reviewUrl && (
            <p className="type-body-sm text-muted-foreground">
              Needs setup: paste your Google review link below. Until then this
              automation stays off and nothing is sent.
            </p>
          )}
          {!reviews.emailConfigured && (
            <p className="type-body-sm text-muted-foreground">
              Email delivery needs setup: this server has no email configured
              (RESEND_API_KEY), so review asks are logged as not sent and
              apologies can&apos;t be emailed. Unhappy-guest alerts still appear
              here.
            </p>
          )}

          <GoogleReviewLinkForm
            action={updateGoogleReviewUrl.bind(null, restaurant.id)}
            defaultValue={reviews.reviewUrl}
            disabled={false}
          />

          <div className="flex flex-col gap-3">
            <h3 className="type-label">Unhappy guests</h3>
            {alerts.length === 0 ? (
              <p className="type-body-sm text-muted-foreground">
                No alerts. When a guest who left their details rates a visit 1–2
                stars, it shows up here (and in your email, unless you&apos;ve
                turned unhappy-guest alerts off in Settings).
              </p>
            ) : (
              alerts.map((alert) => (
                <RecoveryAlertCard
                  key={alert.id}
                  alert={alert}
                  emailConfigured={reviews.emailConfigured}
                  send={sendRecoveryApology.bind(null, restaurant.id)}
                  redraft={redraftRecoveryApology.bind(null, restaurant.id)}
                  dismiss={dismissRecoveryAlert.bind(null, restaurant.id)}
                />
              ))
            )}
          </div>

          {sendLog.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="type-label">Recent activity</h3>
              <ul className="flex flex-col gap-1">
                {sendLog.map((entry) => (
                  <li
                    key={entry.id}
                    className="type-body-sm flex flex-wrap gap-x-2"
                  >
                    <span className="font-medium">{entry.guestName}</span>
                    <span className="text-muted-foreground">
                      {entry.automation === "recovery_apology"
                        ? "Apology"
                        : "Review ask"}{" "}
                      — {SEND_STATUS_LABELS[entry.status]} ·{" "}
                      {sendReasonLabel(entry.reason)} ·{" "}
                      {new Date(entry.createdAt).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
