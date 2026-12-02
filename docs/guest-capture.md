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
