# Welcome reward and loyalty points (Growth Suite A2)

The second Growth Suite automation: the free appetizer the capture
card promises (A1, `docs/guest-capture.md`) becomes a code the guest
brings back, and every served order earns the guest points. Shipped in
migration `20261204090000_guest_rewards.sql`.

## Where it lives

- **Diner side:** the code appears on the capture card the moment a
  guest is captured (and in `GuestRewardBanner` on the menu while it
  is still live), is emailed when the guest ticked the email box and
  this server has Resend configured, and is redeemed from the cart —
  `RewardCodeForm` on the cart page, priced by `getCart()` and
  re-priced for real by `submit_order()`. Points show on the cart and
  the menu banner.
- **Owner side:** the **Automations** page's rewards card — its own
  on/off switch (`guest_rewards_enabled`), what the reward is (one
  dish, or a category up to a cap), the points rate, and the honest
  counters: codes issued, codes redeemed, points given. When no reward
  is chosen yet, or email is not configured on the server, the card
  says "needs setup" rather than letting the automation fail quietly.
  Points balances live in the Guest Book's points column.

## The rules that matter

- **One live code per guest.** `issue_welcome_reward()` — called
  right after `capture_guest()` in the capture action — returns the
  guest's existing live code if they have one; a fresh code is minted
  only when none is live. A partial unique index
  (`status = 'issued'`) makes the rule structural. Codes are 10
  characters from a 30-symbol alphabet (no 0, 1, I, L, O, U), minted
  from `gen_random_uuid()` bytes with rejection sampling (never
  pgcrypto — the PGlite test harness can't install it), good for
  14 days, single-use.
- **The offer is snapshotted at issuance.** The code row carries the
  kind, the dish or category, the cap and the wording
  ("Free Garlic Naan") as they were when it was issued. Changing the
  settings afterwards changes future codes, never one already in a
  guest's pocket.
- **Code + phone is the credential.** `apply_reward_code()` attaches
  a code to the caller's own cart only when the code and the phone it
  was issued to are presented together, at the restaurant the
  caller's session is seated at. A wrong phone and an unknown code
  get the same `REWARD_NOT_FOUND`, so neither can be used to probe
  for the other. Attempts are throttled per sitting — noted by
  `note_reward_code_attempt()` before the apply, the Batch 8 signal
  pattern, because a refusal raised inside the apply would roll its
  own attempt row back with it.
- **The burn happens at submit, in `submit_order()`.** Attaching a
  code to a cart changes nothing but the cart. `submit_order()`
  re-validates the code under the cart lock (still issued, unexpired,
  rewards still on, this restaurant), prices one eligible unit — the
  priciest, up to the cap in category mode — off the subtotal before
  tax, writes the discount and the code onto that order line (so the
  kitchen ticket shows why the line costs what it costs), and marks
  the code redeemed in the same transaction. An abandoned cart, a
  refused submission, and an idempotent replay all leave the code
  exactly as they found it; a cart with nothing the code covers is
  refused with `REWARD_NO_ELIGIBLE_ITEM` and the code survives.
  Shared table-group orders don't redeem codes — the code belongs to
  one guest — so the cart hides the form in group mode.
- **Points land on served, never on cancelled.** The points block in
  `transition_order_status()` runs on the transition to `served`
  (which ticket-group transitions also funnel through), at the
  owner's rate (`loyalty_points_per_dollar`, default 1, 0 = off):
  `floor(order.total × rate)`, recorded in `guest_point_events` with
  a unique `order_id`, so replays and split tickets can never pay
  twice. The guest is the one who captured during the order's
  sitting — or, when that sitting never captured, the guest whose
  code the order redeemed (the code plus its phone is the link).
- **Email is a copy, never the delivery.** The code is on the
  guest's screen before any email is attempted. The emailed copy
  (`sendWelcomeRewardEmail`) goes only to a freshly issued code's
  guest, only when they gave an address and ticked the email box,
  only when Resend is configured — with the code itself as Resend's
  idempotency key. It is deliberately not the owner-email dispatch
  machinery: a guest is not a user.
- **Guest data stays owner/manager information.** `guest_reward_codes`
  and `guest_point_events` carry the same single SELECT policy as
  `guests` and no write policies; `guest_reward_attempts` has RLS on
  and no policies at all — it is an internal ledger, written only by
  the definer functions. Every diner-facing function derives the
  guest and restaurant from the caller's own session.

## Tests

- `tests/unit/guest-reward-core.test.ts` — code shape and input
  tidying, which line a code covers and for how much (dish and cap
  modes), points flooring at the owner's rate.
- `tests/integration/db/guest-rewards.test.ts` — issuance and
  one-live-code-per-guest, reissue after expiry, redemption pricing
  through `submit_order()`, burn-on-submit vs the abandoned cart,
  double-redemption and cross-restaurant refusals, expired and
  throttled attempts, points on served (both guest-resolution paths)
  and withheld on cancelled, the owner's rate, owner/manager-only
  reads, and the absence of any direct write path.
