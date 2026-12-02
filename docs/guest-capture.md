# Guest capture and the Guest Book (Growth Suite A1)

The first Growth Suite automation: a diner seated at a table is offered
a free appetizer on their next visit in exchange for their name, phone,
email and birthday, and the restaurant gets a Guest Book of everyone
who said yes. Shipped in migration `20261203090000_guest_capture.sql`.

## Where it lives

- **Diner side:** `GuestCaptureCard` on the menu page, under the
  waiter's introduction. It renders only for a guest with an active
  session at that restaurant, while the restaurant has capture switched
  on, who hasn't already captured during this sitting — decided by
  `guest_capture_state()` and `src/lib/guests/capture-queries.ts`. It
  never blocks the menu or ordering, and dismissing it is remembered
  for the rest of the browser session.
- **Owner side:** the **Automations** page (`/dashboard/automations`) —
  the hub every later automation joins as a card. The capture card
  carries the on/off switch, the counts (guests captured, visits
  recorded) and the Guest Book: a searchable list with a CSV export at
  `/dashboard/automations/export`.

## The rules that matter

- **The session decides.** `capture_guest()` takes no restaurant or
  table from the client; the caller's own active `customer_sessions`
  row decides both, the same trust model as
  `restaurant_wifi_for_guest()`. There is no way to capture into
  another restaurant.
- **One guest per phone per restaurant.** A unique index on
  `(restaurant_id, phone_e164)` is the merge key. A capture from a new
  sitting with a known phone updates the details given and increments
  `visit_count`; a re-capture inside the same sitting (one row per
  session in `guest_visits`) merges without counting.
- **Consent is recorded, never assumed, never silently dropped.** The
  two checkboxes (texts, email) start unticked; a tick stores a
  timestamp. A later capture without a tick does not clear an earlier
  consent — withdrawal is a deliberate act, not a side effect of
  ordering lunch.
- **Contact details are owner/manager information.** `guests` has a
  single SELECT policy (`is_restaurant_manager_or_owner`) and no
  write policies at all; staff and kitchen roles read nothing, and
  `capture_guest()` is the only write path. Points exist on the row
  for the welcome-reward PR and stay 0 here.
- **The switch is real.** `guest_capture_enabled` on
  `restaurant_settings` is checked inside `capture_guest()`, so
  turning it off on the Automations page stops captures everywhere,
  not just the card's rendering.
- **Throttled like everything public.** Captures are counted per
  table over a five-minute window inside `capture_guest()` (the
  Batch 8 pattern; per table, never per IP — see
  `docs/production-audit.md`).

## Tests

- `tests/unit/guest-capture-core.test.ts` — phone normalisation to
  E.164, birthday validation, the capture schema, consent handling.
- `tests/integration/db/guest-capture.test.ts` — the merge, visit
  counting, the switch, the no-session refusal, owner/manager-only
  reads (including cross-tenant denial), and the absence of any
  direct write path.
- `capture_guest` and `guest_capture_state` are listed as signed-in
  only in `tests/integration/db/function-grants.test.ts`.

## Unsubscribing (20261209090000)

Every guest email — the welcome code, the review ask, an owner's
apology — carries a way out: an **Unsubscribe** link in the footer and
the `List-Unsubscribe` / `List-Unsubscribe-Post` headers (RFC 8058) that
give Gmail and Apple Mail their own one-click button.

- **The token is the credential.** Each guest has a random
  `unsubscribe_token`; it can only stop that guest's email from that
  restaurant (and show the restaurant's name). Guests have no account,
  so `guest_unsubscribe_preview()` and `unsubscribe_guest_email()` are
  anon-callable by design; unknown tokens are counted in
  `guest_unsubscribe_misses` and past 300 in ten minutes, platform-wide,
  both answer "not found" without looking (the Batch 8 pattern).
- **Never on a GET.** The footer link opens `/unsubscribe/<token>`, a
  page that asks once and stops on the button — mail scanners fetch
  every link in an email. Mail clients' one-click button POSTs to
  `/api/unsubscribe/<token>`, which answers the same whether or not the
  token was known.
- **What it does.** Clears `email_consent_at` — the field every guest
  email path already checks before sending — and stamps
  `email_unsubscribed_at`. The guest, their visits, points and live code
  stay. Ticking the email box again at the table on a later visit is
  consent given again, deliberately.
- Tests: `tests/unit/guest-unsubscribe.test.ts`,
  `tests/integration/db/guest-unsubscribe.test.ts`.
