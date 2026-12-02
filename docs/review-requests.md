# Review requests and unhappy-guest recovery (Growth Suite A3)

The third Growth Suite automation: about two hours after a guest's food
is served, a guest who left their email and agreed to hear from the
restaurant gets one email asking for a Google review. A guest who rated
the visit 1–2 stars reaches the owner first, with their feedback and a
drafted apology. Shipped in migration
`20261205090000_guest_review_requests.sql`.

## What an owner sees

- **Automations → Reviews & recovery.** Its own on/off switch, the
  Google review link (the same `restaurants.google_review_url` the
  on-page review prompt uses — one link, set here or in Settings), and
  the counters: review asks sent, owner alerts raised, and visits not
  emailed (no address or no consent). There is no "reviews gained"
  number: Tableside can't see what a guest does on Google, so it
  doesn't pretend to.
- **Needs setup.** With no review link the switch can't be turned on
  (`set_review_requests_enabled()` refuses, `REVIEW_LINK_MISSING`), and
  clearing the link switches the automation off (a trigger on
  `restaurants`). With no `RESEND_API_KEY` the card says email needs
  setup; each would-be ask is logged as skipped
  (`email_not_configured`) rather than failing silently, and owner
  alerts still appear on the dashboard.
- **Unhappy guests.** Each 1–2 star visit is an alert card: the guest,
  the order, the stars, their comment, and a drafted apology in an
  editable box, with **Send apology**, **Redraft with AI** and
  **Release review email, no apology**. The same alert is emailed to each owner who hasn't turned
  **Unhappy-guest alerts** off under Settings → Emails (the phase F
  opt-out pattern, a new per-owner column `email_guest_alerts`).
- **Recent activity.** The last entries of the `automation_sends` log,
  each with its status and reason in words.

## The rules that matter

- **Why the routing is policy-safe (a deliberate change from the
  original A3 spec).** The spec said a 1–2 star guest gets no review ask
  at all. That is "review gating" — asking only happy customers for
  public reviews — which Google's review policy forbids, and which can
  get a restaurant's reviews removed or its listing flagged. This repo
  already refuses it for the on-page link (`20261130090000`,
  `src/lib/reviews/core.ts`). So the owner chose: **every consented,
  contactable guest gets the same review email, whatever they rated**,
  and a rating never withholds it for good.
- **How the hold works.** A 1–2 star visit raises an owner alert (with
  the drafted apology) and its review email is logged as `held` /
  `held_pending_owner`. While it is held, sweeps hand the sender
  nothing for that guest — no address, no link — and the integration
  tests prove it stays unsent. It leaves the hold one of three ways,
  each logged: the owner sends the apology and the ask goes at the end
  of that same email (`sent` / `included_in_apology`); the owner
  presses **Release review email, no apology** and the next sweep sends
  it (`released_by_owner` → `sent`); or 48 hours pass with nobody
  acting and the next sweep sends it (`hold_expired` → `sent`) — the
  timer is what guarantees a rating can never permanently withhold the
  ask.
- **Once per guest per visit, in the database.** A visit is a customer
  session (the sitting the guest captured in — A1's `guest_visits` — or
  whose order redeemed their welcome code). `automation_sends` has a
  unique index on `(automation, guest_id, session_id)`; two orders in
  one sitting are one visit, two overlapping sweeps can't both claim it,
  and a direct second insert fails.
- **Consent is checked where the decision is made.**
  `claim_review_requests()` reads the guest's own row: no address →
  `skipped / no_email`; no tick in the email box → `skipped /
no_email_consent`. Neither is ever handed to the sender, and a guest
  who withdraws consent while their ask is held is logged as skipped
  when it would have been released. An apology to a guest without
  consent is refused (`RECOVERY_NO_CONSENT`).
- **Everything is logged, with a reason.** One `automation_sends` row
  per decision: automation (`review_request` / `recovery_apology`),
  guest, order, visit, channel, status (`pending`, `sent`, `failed`,
  `skipped`, `held`), reason (`no_feedback`, `rating_4_5`, `rating_3`,
  `held_pending_owner`, `released_by_owner`, `hold_expired`,
  `included_in_apology`, `owner_sent`, `no_email`, `no_email_consent`,
  `email_not_configured`), whether the review link went in that
  message, and the provider's message id or error.
- **Nothing reaches a guest without the owner on the recovery path.**
  The apology is only ever sent by an owner or manager pressing Send —
  `claim_recovery_apology()` (once per visit; a failed attempt may be
  retried) then `finish_recovery_apology()`, both checking the caller
  against the alert's own restaurant.
- **The AI draft is a draft, behind guards.** The first draft is made by
  the sweep on the free drafting model (`freeModelDraft`, free models
  only, counted in `ai_usage`, at most two per run on a 15-second
  budget); later ones are one tap on the hub (capped at five per
  alert). The guest's comment is fenced as data in the prompt, and every
  reply must pass `acceptApologyDraft()` (`src/lib/automations/
review-core.ts`): no offers, refunds, discounts, codes, amounts,
  links, phone numbers, email addresses, or mentions of reviews or
  stars — the model can never put a promise in the owner's mouth. A
  refused or missing reply falls back to a hand-written template.
- **Two schedulers, one sweep.** Vercel's Hobby plan runs a cron at
  most once a day, so "about two hours" comes from an hourly Supabase
  `pg_cron` job that calls `/api/cron/review-requests` only when
  `review_requests_due()` is true (the order-ring shape). A daily Vercel
  cron (22:00 UTC) is the backstop; the sweep's 2–28 hour window means a
  deployment without the pg_cron secrets still asks every guest, a day
  late at worst. The route accepts `CRON_SECRET` (Vercel) or
  `REVIEW_REQUESTS_SECRET` (pg_cron) and refuses everything else.
- **Who can read it.** `automation_sends` and `guest_recovery_alerts`
  have a single owner/manager SELECT policy and no write policies; the
  sweep's functions are `service_role` only.

## Late ratings (20261211090000)

A diner can rate up to two days after ordering, so a 1–2 star rating
can arrive after the visit's review email was already decided. The
sweep now raises the same unhappy-guest alert for it (same guests — an
email and consent on file — same automation switch, once per visit,
within a week of the rating). Nothing is held, because the ask already
went: the alert email and card say so, the apology carries no review
link, and the button reads "Dismiss".

## Setup per project (production)

1. Set `REVIEW_REQUESTS_SECRET` on Vercel (`openssl rand -hex 32`).
2. Add it and the URL to Supabase Vault:
   `select vault.create_secret('https://tableside.menu/api/cron/review-requests', 'review_requests_url');`
   `select vault.create_secret('<the same value>', 'review_requests_secret');`

Until both exist the hourly job calls nothing and the daily Vercel cron
does the work. `RESEND_API_KEY` must be set for anything to be emailed.

## Not in this PR

- SMS (the capture card records SMS consent; this batch emails only).
- Push notifications for the owner alert: the push subscriptions are
  kitchen devices registered from the kitchen page, with no per-kind
  opt-out, and guest feedback is owner/manager information. The alert
  is on the dashboard and in email.

## Tests

- `tests/unit/review-requests-core.test.ts` — the routing decision
  (stars → path, the consent and contactability gates, the link gate),
  the apology guard, prompt and template, the three emails, and the
  boundary pins (the sweep is imported only by its secret-checked cron
  route; the route checks the secret first; the daily schedule).
- `tests/integration/db/review-requests.test.ts` — no message without
  consent, no second message for the same visit, the 1–2 star path
  raises an owner alert and holds the review email unsent before the owner acts, release by the owner,
  by 48-hour expiry and with the apology, every row logged with its
  reason, the owner alert opt-out, and cross-tenant / staff isolation.
- The new functions are in `tests/integration/db/function-grants.test.ts`.
