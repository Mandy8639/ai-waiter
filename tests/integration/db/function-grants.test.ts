// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./setup";

/**
 * Who may EXECUTE which database function, checked against the catalog.
 *
 * The harness (setup.ts) applies Supabase's default function privileges —
 * EXECUTE to anon, authenticated and service_role on every new public
 * function — before running the migrations. So these assertions see what
 * the live project sees. That gap is how the Stripe webhook functions were
 * callable by anyone with the anon key until
 * 20260919090000_revoke_anon_from_server_functions.sql.
 */

/** Only the Stripe webhooks (service_role) may call these. No caller check inside — the grant IS the protection. */
const WEBHOOK_ONLY = [
  "mark_order_payment_succeeded",
  "mark_order_payment_failed",
  "mark_refund_settled",
  "record_restaurant_subscription",
  // Razorpay webhooks (20261215090000): same rule, different rail.
  "settle_razorpay_payment",
  "mark_razorpay_payment_failed",
  // Razorpay external refunds (20261217090000).
  "record_external_razorpay_refund",
  // Razorpay refund settlement from the webhook (20261218090000).
  "mark_razorpay_refund_settled",
];

/**
 * Server-only, called with the secret key after the server's own checks.
 * save_platform_models (20261024090000, 20261027090000) and
 * clear_platform_models (20261027090000) change which AI models every
 * restaurant uses, and save_waiter_model_override (20261031090000) one
 * restaurant's or plan's waiter; /admin calls them only for the platform
 * admin.
 */
const SERVER_ONLY = [
  "mark_tap_to_pay_succeeded",
  "settle_tap_to_pay",
  "set_terminal_location",
  "save_platform_models",
  "clear_platform_models",
  "save_waiter_model_override",
  "admin_update_plan",
  "admin_set_free_month",
  "ai_cost_summary",
  // Review requests (20261205090000): the sweep's calls, reached only from
  // the secret-checked cron route through the service-role client. The
  // grant is the protection — any signed-in caller could otherwise claim
  // (and so silence) another restaurant's review asks.
  "claim_review_requests",
  "record_automation_send",
  "set_recovery_alert_draft",
  "review_request_candidates",
  "review_requests_due",
  // AI waiter watchdog (20261206090000): the daily summary's count.
  "count_ai_waiter_incidents",
  // Kitchen-delay alerts (20261207090000): the scheduler's claim and the
  // internal finder behind it.
  "claim_kitchen_delays",
  "kitchen_late_orders",
  // Monday digest (20261208090000): one restaurant's week, for the cron.
  "get_weekly_digest",
  // Reservation reminders and follow-ups (20261210090000): the sweep's calls.
  "claim_reservation_messages",
  "record_reservation_message",
  "reservation_messages_candidates",
  // Guest unsubscribe (20261209090000): the sweep's lookup of a guest's link.
  "guest_unsubscribe_token_for_send",
];

/** Signed-in callers only; each checks its caller inside as well. */
const SIGNED_IN_ONLY = [
  "count_recent_orders_for_session",
  "start_tap_to_pay_payment",
  "attach_tap_to_pay_intent",
  "cancel_tap_to_pay_payment",
  "customer_cancel_order",
  "staff_place_order",
  "create_printer",
  "update_printer",
  "delete_printer",
  "rotate_printer_token",
  "request_print",
  "restaurant_print_capabilities",
  "adjust_order",
  "remove_order_adjustment",
  "settle_up_orders",
  "create_staff_split",
  "cancel_staff_split",
  "pay_split_in_person",
  "start_split_terminal_payment",
  "settle_up_splits",
  "preview_day_close",
  "close_day",
  "set_approval_pin",
  "clear_approval_pin",
  "my_approval_pin_set",
  "verify_approval_pin",
  "attach_copied_refund",
  "square_unsynced",
  "transition_order_status",
  "get_restaurant_staff",
  "record_in_person_payment",
  "set_menu_item_availability",
  "set_menu_item_sold_out_until_next_opening",
  "set_modifier_option_availability",
  "pause_new_orders",
  "resume_new_orders",
  "set_kitchen_busy",
  // A restaurant's own billing state (20261018120000); checks membership.
  "get_restaurant_billing",
  // Pickup ordering (20261022090000). The first two read and write the
  // caller's own session's cart; the third checks restaurant membership.
  "get_pickup_options",
  "set_cart_pickup",
  "change_pickup_time",
  // Guest insights (20261029090000); owner/manager, checked inside.
  "get_guest_insights",
  // Reviewed 2026-10-17 and revoked from anon by
  // 20261017090000_revoke_anon_from_signed_in_functions.sql. Each checks
  // its caller inside or is a small helper; no signed-out page calls them.
  "add_restaurant_staff_by_email",
  "assert_can_view_reports",
  "attach_payment_checkout_session",
  "attach_refund_stripe_id",
  "cancel_pending_refund",
  // Guest capture (20261203090000): capture derives the restaurant from
  // the caller's own session; the state check answers for that session.
  "capture_guest",
  // Welcome reward (20261204090000): all four derive the guest and the
  // restaurant from the caller's own session; a code is only ever
  // applied with the phone it was issued to.
  "apply_reward_code",
  "cart_belongs_to_caller",
  "commit_menu_import",
  "confirm_menu_item_allergens",
  "confirm_reservation_request",
  "confirmed_allergen_ids",
  "count_recent_reservation_requests",
  "create_reservation",
  "create_restaurant",
  "current_restaurant_role",
  "get_best_selling_items",
  "get_kitchen_queue_ahead",
  "get_payment_history",
  "get_public_payment_settings",
  "get_takings_by_method",
  "get_takings_summary",
  "guest_capture_state",
  "guest_reward_state",
  "is_restaurant_manager_or_owner",
  "issue_welcome_reward",
  "is_restaurant_member",
  "is_valid_order_status_transition",
  "is_valid_reservation_status_transition",
  "link_restaurant_payment_account",
  // Razorpay connection (20261215090000): each checks the caller is the
  // restaurant's owner/manager inside, as link_restaurant_payment_account
  // does.
  "link_restaurant_razorpay_account",
  "unlink_restaurant_razorpay_account",
  "get_razorpay_connection",
  "merge_orders_into_ticket",
  "note_reward_code_attempt",
  // Review requests & recovery (20261205090000): each finds the alert (or
  // takes the restaurant) and checks the caller is its owner/manager
  // inside; set_my_guest_alert_email touches only the caller's own row.
  "set_review_requests_enabled",
  "save_recovery_alert_draft",
  "claim_recovery_apology",
  "finish_recovery_apology",
  "dismiss_recovery_alert",
  // Kitchen-delay alerts (20261207090000): members of that restaurant only.
  "get_late_kitchen_orders",
  "set_my_guest_alert_email",
  // Monday digest (20261208090000): the caller's own row only.
  "set_my_weekly_digest_email",
  // Reservations (20261210090000): front of house of that restaurant (and,
  // for the follow-up opt-in, the guest who made the request).
  "reschedule_reservation",
  "set_reservation_followup_consent",
  // Guest unsubscribe (20261209090000): the caller's own captured guest's
  // token, for their own welcome email.
  "my_guest_unsubscribe_token",
  // AI waiter watchdog (20261206090000): logs against the caller's own
  // active session only, capped per session.
  "record_ai_waiter_incident",
  "order_belongs_to_caller",
  "order_status_rank",
  "payment_refunded_total",
  "platform_fee_for_payment",
  "platform_fee_minor_units",
  "recompute_order_status_from_groups",
  "record_cash_payment",
  "remove_reward_code",
  "request_reservation",
  "reverse_cash_payment",
  "role_can_transition_order",
  "split_order_into_tickets",
  "start_order_payment",
  "start_refund",
  "attach_refund_square_id",
  "attach_refund_razorpay_id",
  "submit_order",
  "sync_restaurant_payment_account_status",
  "transition_reservation_status",
  "transition_ticket_group_status",
  "update_reservation_details",
];

/**
 * Functions anon is MEANT to call, each with a decision behind it. Distinct
 * from the pending-review list below, which is a backlog: this list is the
 * reviewed answer, and it is expected to stay small.
 *
 * - get_staff_invitation_preview: the person following a staff invitation
 *   link has no account yet by definition, so the page that tells them what
 *   they have been invited to runs signed out. Read-only, returns the
 *   restaurant name / role / state and nothing else, and the token is the
 *   authorization — the same trust model as get_table_by_token. See
 *   20260926090000_staff_invitations.sql.
 * - get_tab_split, start_split_payment, attach_split_checkout_session,
 *   get_split_payment_checkout: a guest paying their part of a split bill
 *   opens a link on their own phone and may never have scanned the table's
 *   QR code, so they are signed out. The split's token is the
 *   authorization; what it allows is reading the bill and PAYING part of
 *   it, which takes nothing from anyone. No function a signed-out caller
 *   can reach releases a claim or marks anything paid — only Stripe's
 *   signed webhook does. See 20261002090000_split_bill.sql.
 * - get_menu_translations, get_menu_languages: the menu is public — a
 *   diner reads it before (or without) scanning a table — so its approved
 *   translations are too. Read-only, approved and current rows only, for
 *   active restaurants only. See 20261003090000_menu_translations.sql.
 * - get_public_menus: which of a restaurant's published menus are on now,
 *   their hours and sections — the public menu page needs it before any
 *   QR scan. Read-only; drafts and inactive restaurants are excluded. See
 *   20261004090000_multiple_menus.sql.
 * - get_kitchen_status: whether new orders are paused and how much longer
 *   food is taking, shown on every diner page before anyone orders —
 *   including signed-out visitors browsing the menu. Two values, nothing
 *   else; expired ones read as off. See 20261015090000_kitchen_busy_mode.sql.
 * - get_table_by_token, count_recent_sessions_for_table: the QR scan route
 *   (src/app/r/[restaurantSlug]/table/[token]/route.ts) runs both before
 *   the anonymous sign-in. The table's token is the authorization; the
 *   count is the per-table session rate limit and returns a number only.
 * - get_public_order_settings: whether the restaurant takes orders and
 *   allows notes or AI suggestions, shown on the public menu and dish pages
 *   before any scan. Four booleans.
 * - get_special_hours_today: whether the restaurant is closed today or on
 *   special hours (a holiday), with the owner's short public note, shown
 *   on the public menu before any scan. Today's row only, active
 *   restaurants only. See 20261019090000_service_features.sql.
 * - is_menu_item_publicly_visible, is_restaurant_publicly_active: called
 *   by the {anon, authenticated} SELECT policies on the menu tables, so the
 *   public menu cannot load without them. Each returns one boolean about
 *   whether something is published.
 * - guest_unsubscribe_preview, unsubscribe_guest_email: the unsubscribe
 *   link in a guest's email (20261209090000). A guest has no account, so
 *   the link's random per-guest token is the whole credential; all it can
 *   do is stop that guest's email from that restaurant (and show the
 *   restaurant's name). Unknown tokens are throttled platform-wide.
 *
 * Every other public function is refused to anon (reviewed 2026-10-17).
 * Never add to this list without the same kind of reason.
 */
const ANON_BY_DESIGN = [
  "get_kitchen_status",
  "get_most_ordered_dishes",
  "get_staff_invitation_preview",
  "get_tab_split",
  "start_split_payment",
  "attach_split_checkout_session",
  "get_split_payment_checkout",
  "get_menu_translations",
  "get_menu_languages",
  "get_public_menus",
  "get_table_by_token",
  "count_recent_sessions_for_table",
  "get_public_order_settings",
  "get_special_hours_today",
  "is_menu_item_publicly_visible",
  "is_restaurant_publicly_active",
  "guest_unsubscribe_preview",
  "unsubscribe_guest_email",
];

describe("function EXECUTE grants", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.close();
  });

  async function grants() {
    const { rows } = await db.admin.query<{
      name: string;
      anon: boolean;
      authenticated: boolean;
      service_role: boolean;
    }>(
      `select p.proname as name,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
              has_function_privilege('service_role', p.oid, 'execute') as service_role
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.prorettype <> 'trigger'::regtype;`,
    );
    return rows;
  }

  it.each([...WEBHOOK_ONLY, ...SERVER_ONLY])(
    "%s is callable by service_role only",
    async (name) => {
      const row = (await grants()).find((r) => r.name === name);
      expect(row).toBeDefined();
      expect(row).toMatchObject({
        anon: false,
        authenticated: false,
        service_role: true,
      });
    },
  );

  it.each(SIGNED_IN_ONLY)(
    "%s is refused to anon and allowed to signed-in callers",
    async (name) => {
      const row = (await grants()).find((r) => r.name === name);
      expect(row).toBeDefined();
      expect(row).toMatchObject({ anon: false, authenticated: true });
    },
  );

  it("never lets anon call a function that signed-in users cannot", async () => {
    // A function withheld from authenticated is server-only by intent; if
    // anon can still reach it, a revoke was forgotten.
    const leaked = (await grants())
      .filter((r) => r.anon && !r.authenticated)
      .map((r) => r.name);
    expect(leaked).toEqual([]);
  });

  it("exposes no new function to anon beyond the reviewed list", async () => {
    const anonCallable = (await grants())
      .filter((r) => r.anon)
      .map((r) => r.name);
    const unexpected = anonCallable.filter(
      (name) => !ANON_BY_DESIGN.includes(name),
    );
    expect(unexpected).toEqual([]);
  });

  it.each(ANON_BY_DESIGN)(
    "%s is anon-callable on purpose, and still is",
    async (name) => {
      // The mirror of the honesty test below: if a later migration revokes
      // anon from a by-design entry, that is a deliberate change of mind and
      // this list should say so rather than quietly disagreeing.
      const row = (await grants()).find((r) => r.name === name);
      expect(row).toBeDefined();
      expect(row).toMatchObject({ anon: true });
    },
  );

  it("really refuses anon at call time, not just in the catalog", async () => {
    await expect(
      db.asAnon((c) =>
        c.query(
          "select public.mark_order_payment_succeeded('cs_test_x', null);",
        ),
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      db.asAnon((c) =>
        c.query(
          "select public.record_restaurant_subscription($1, $2, 'cus', 'sub', 'active', now(), false);",
          [crypto.randomUUID(), crypto.randomUUID()],
        ),
      ),
    ).rejects.toThrow(/permission denied/i);
    // From the 2026-10-17 review: a staff report and order submission.
    await expect(
      db.asAnon((c) =>
        c.query("select * from public.get_takings_summary($1, now(), now());", [
          crypto.randomUUID(),
        ]),
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      db.asAnon((c) =>
        c.query("select public.current_restaurant_role($1);", [
          crypto.randomUUID(),
        ]),
      ),
    ).rejects.toThrow(/permission denied/i);
  });
});
