// @vitest-environment node
//
// Razorpay, phase 1 (20261215090000): an Indian restaurant's own
// Razorpay account, connected by API keys. The provider switch names
// Razorpay, readiness is the connection itself (no Stripe account
// involved), and settlement goes through its own service-role function
// with the same answers as the other providers'.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./setup";
import { addMember, fullOrderFixture } from "./helpers";

type Fixture = Awaited<ReturnType<typeof fullOrderFixture>>;

let keySeq = 0;
function uniqueKeyId(): string {
  keySeq += 1;
  return `rzp_test_T${keySeq}${Math.random().toString(36).slice(2, 8)}`;
}

interface StartRow {
  payment_id: string;
  amount: string;
  tip_amount: string;
  total_amount: string;
  currency: string;
  stripe_account_id: string | null;
  provider: string;
}

describe("Razorpay payments", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });
  afterAll(async () => {
    await db.close();
  });

  async function acceptCard(restaurantId: string) {
    await db.admin.query(
      "update public.restaurant_settings set accept_card = true, tipping_enabled = true where restaurant_id = $1;",
      [restaurantId],
    );
  }

  const link = (userId: string, restaurantId: string, keyId = uniqueKeyId()) =>
    db.asUser(userId, (c) =>
      c.query<{ key_id: string }>(
        "select * from public.link_restaurant_razorpay_account($1, $2, $3, $4);",
        [
          restaurantId,
          keyId,
          "v1.encrypted.key-secret",
          "v1.encrypted.webhook-secret",
        ],
      ),
    );

  /** Card on, an owner added, Razorpay connected by that owner. No Stripe account anywhere. */
  async function razorpayRestaurant(f: Fixture) {
    await acceptCard(f.restaurantId);
    const ownerId = await db.createAuthUser();
    await addMember(db, f.restaurantId, ownerId, "owner");
    const keyId = uniqueKeyId();
    await link(ownerId, f.restaurantId, keyId);
    return { ownerId, keyId };
  }

  const provider = async (restaurantId: string) =>
    (
      await db.admin.query<{ p: string }>(
        "select public.restaurant_card_provider($1) as p;",
        [restaurantId],
      )
    ).rows[0].p;

  const startOrder = (userId: string, orderId: string, tip = 0) =>
    db.asUser(userId, (c) =>
      c.query<StartRow>("select * from public.start_order_payment($1, $2);", [
        orderId,
        tip,
      ]),
    );

  it("is Stripe until Razorpay is connected, then Razorpay — even over Square", async () => {
    const f = await fullOrderFixture(db);
    expect(await provider(f.restaurantId)).toBe("stripe");
    await razorpayRestaurant(f);
    expect(await provider(f.restaurantId)).toBe("razorpay");
    // A Square switch underneath changes nothing: the connection wins.
    await db.admin.query(
      `insert into public.restaurant_pos_integrations
         (restaurant_id, provider, external_location_id, is_enabled, payments_enabled)
       values ($1, 'square', 'LOC1', true, true);`,
      [f.restaurantId],
    );
    await db.admin.query(
      `insert into public.pos_credentials (restaurant_id, provider, merchant_id, access_token_enc)
       values ($1, 'square', 'M1', 'v1.a.b.c');`,
      [f.restaurantId],
    );
    expect(await provider(f.restaurantId)).toBe("razorpay");
  });

  it("links for an owner or manager, and refuses staff, kitchen and outsiders", async () => {
    const f = await fullOrderFixture(db);
    const { keyId } = await razorpayRestaurant(f);
    const { rows } = await db.admin.query<{ key_id: string }>(
      "select key_id from public.restaurant_razorpay_connections where restaurant_id = $1;",
      [f.restaurantId],
    );
    expect(rows[0].key_id).toBe(keyId);

    for (const role of ["staff", "kitchen"] as const) {
      const g = await fullOrderFixture(db);
      const userId = await db.createAuthUser();
      await addMember(db, g.restaurantId, userId, role);
      await expect(link(userId, g.restaurantId)).rejects.toThrow(
        /PAYMENT_ACCOUNT_FORBIDDEN/,
      );
    }

    const outsider = await db.createAuthUser();
    await expect(link(outsider, f.restaurantId)).rejects.toThrow(
      /PAYMENT_ACCOUNT_FORBIDDEN/,
    );
  });

  it("rejects a key id that is not Razorpay's shape", async () => {
    const f = await fullOrderFixture(db);
    const ownerId = await db.createAuthUser();
    await addMember(db, f.restaurantId, ownerId, "owner");
    await expect(
      link(ownerId, f.restaurantId, "not_a_razorpay_key"),
    ).rejects.toThrow(/PAYMENT_ACCOUNT_INVALID_ID/);
  });

  it("reads back only the public face of the connection, and unlinks", async () => {
    const f = await fullOrderFixture(db);
    const { ownerId, keyId } = await razorpayRestaurant(f);
    const { rows } = await db.asUser(ownerId, (c) =>
      c.query<{ key_id: string; key_mode: string }>(
        "select * from public.get_razorpay_connection($1);",
        [f.restaurantId],
      ),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].key_id).toBe(keyId);
    expect(rows[0].key_mode).toBe("test");
    // The read path has no secret to give back, by construction.
    expect(Object.keys(rows[0])).not.toContain("key_secret_enc");
    expect(Object.keys(rows[0])).not.toContain("webhook_secret_enc");

    const { rows: unlinked } = await db.asUser(ownerId, (c) =>
      c.query<{ r: boolean }>(
        "select public.unlink_restaurant_razorpay_account($1) as r;",
        [f.restaurantId],
      ),
    );
    expect(unlinked[0].r).toBe(true);
    expect(await provider(f.restaurantId)).toBe("stripe");
  });

  it("shows diners a card button with no Stripe account", async () => {
    const f = await fullOrderFixture(db);
    await razorpayRestaurant(f);
    const { rows } = await db.admin.query<{ can_take_card: boolean }>(
      "select can_take_card from public.get_public_payment_settings($1);",
      [f.restaurantId],
    );
    expect(rows[0].can_take_card).toBe(true);
  });

  it("names the provider in the public payment settings", async () => {
    const f = await fullOrderFixture(db);
    await acceptCard(f.restaurantId);
    const settings = () =>
      db.admin.query<{ provider: string }>(
        "select provider from public.get_public_payment_settings($1);",
        [f.restaurantId],
      );
    expect((await settings()).rows[0].provider).toBe("stripe");

    const ownerId = await db.createAuthUser();
    await addMember(db, f.restaurantId, ownerId, "owner");
    await link(ownerId, f.restaurantId);
    expect((await settings()).rows[0].provider).toBe("razorpay");
  });

  it("starts an order payment with no Stripe account to be ready", async () => {
    const f = await fullOrderFixture(db);
    await razorpayRestaurant(f);
    const { rows } = await startOrder(f.customerUserId, f.orderId, 2.5);
    expect(rows).toHaveLength(1);
    expect(rows[0].provider).toBe("razorpay");
    expect(rows[0].stripe_account_id).toBeNull();
    expect(Number(rows[0].tip_amount)).toBe(2.5);
  });

  describe("settlement", () => {
    async function pendingRazorpayPayment() {
      const f = await fullOrderFixture(db);
      await razorpayRestaurant(f);
      const { rows: started } = await startOrder(
        f.customerUserId,
        f.orderId,
        1,
      );
      const payment = started[0];
      const linkId = `plink_${crypto.randomUUID().replaceAll("-", "")}`;
      await db.asUser(f.customerUserId, (c) =>
        c.query("select public.attach_razorpay_payment_link($1, $2, $3);", [
          payment.payment_id,
          linkId,
          "https://rzp.io/l/test",
        ]),
      );
      const totalMinor = Math.round(Number(payment.total_amount) * 100);
      return { f, payment, linkId, totalMinor };
    }

    const settle = (
      linkId: string,
      razorpayPaymentId: string,
      minor: number,
      currency: string,
      method = "upi",
    ) =>
      db.admin
        .query<{ r: string }>(
          "select public.settle_razorpay_payment($1, $2, $3, $4, $5) as r;",
          [linkId, razorpayPaymentId, minor, currency, method],
        )
        .then((r) => r.rows[0].r);

    it("settles a UPI payment once, records it as UPI, then reports a replay", async () => {
      const { payment, linkId, totalMinor } = await pendingRazorpayPayment();
      const payId = `pay_${crypto.randomUUID().replaceAll("-", "")}`;
      expect(await settle(linkId, payId, totalMinor, payment.currency)).toBe(
        "settled",
      );
      expect(await settle(linkId, payId, totalMinor, payment.currency)).toBe(
        "already",
      );
      const { rows } = await db.admin.query<{
        status: string;
        method: string;
        razorpay_payment_id: string;
        paid_at: string | null;
      }>(
        "select status, method, razorpay_payment_id, paid_at from public.order_payments where id = $1;",
        [payment.payment_id],
      );
      expect(rows[0].status).toBe("succeeded");
      expect(rows[0].method).toBe("upi");
      expect(rows[0].razorpay_payment_id).toBe(payId);
      expect(rows[0].paid_at).not.toBeNull();
    });

    it("keeps a card payment recorded as a card payment", async () => {
      const { payment, linkId, totalMinor } = await pendingRazorpayPayment();
      expect(
        await settle(
          linkId,
          `pay_${crypto.randomUUID().replaceAll("-", "")}`,
          totalMinor,
          payment.currency,
          "card",
        ),
      ).toBe("settled");
      const { rows } = await db.admin.query<{ method: string }>(
        "select method from public.order_payments where id = $1;",
        [payment.payment_id],
      );
      expect(rows[0].method).toBe("card");
    });

    it("refuses an amount or currency that doesn't match, and an unknown link", async () => {
      const { payment, linkId, totalMinor } = await pendingRazorpayPayment();
      const payId = `pay_${crypto.randomUUID().replaceAll("-", "")}`;
      expect(
        await settle(linkId, payId, totalMinor - 1, payment.currency),
      ).toBe("mismatch");
      expect(await settle(linkId, payId, totalMinor, "XXX")).toBe("mismatch");
      expect(
        await settle("plink_nope", payId, totalMinor, payment.currency),
      ).toBe("unknown");
      const { rows } = await db.admin.query<{ status: string }>(
        "select status from public.order_payments where id = $1;",
        [payment.payment_id],
      );
      expect(rows[0].status).toBe("pending");
    });

    it("can't be called by a diner or an owner — the webhook settles, nobody else", async () => {
      const { f, payment, linkId, totalMinor } = await pendingRazorpayPayment();
      await expect(
        db.asUser(f.customerUserId, (c) =>
          c.query(
            "select public.settle_razorpay_payment($1, $2, $3, $4, $5);",
            [linkId, "pay_forged", totalMinor, payment.currency, "upi"],
          ),
        ),
      ).rejects.toThrow(/permission denied/);
    });

    it("answers double_paid when the bill was settled another way first", async () => {
      const { f, payment, linkId, totalMinor } = await pendingRazorpayPayment();
      expect(
        await settle(
          linkId,
          `pay_${crypto.randomUUID().replaceAll("-", "")}`,
          totalMinor,
          payment.currency,
        ),
      ).toBe("settled");

      // A second payment for the same order, staged the way a guest
      // paying twice would leave it: pending, with its own link, for
      // the same total the first payment settled.
      const linkId2 = `plink_${crypto.randomUUID().replaceAll("-", "")}`;
      const payId2 = `pay_${crypto.randomUUID().replaceAll("-", "")}`;
      const { rows: staged } = await db.admin.query<{ id: string }>(
        `insert into public.order_payments
           (restaurant_id, status, method, amount, tip_amount, currency, razorpay_payment_link_id)
         values ($1, 'pending', 'card', $2, 0, $3, $4) returning id;`,
        [f.restaurantId, payment.total_amount, payment.currency, linkId2],
      );
      await db.admin.query(
        "insert into public.payment_orders (payment_id, order_id, restaurant_id, amount) values ($1, $2, $3, $4);",
        [staged[0].id, f.orderId, f.restaurantId, payment.total_amount],
      );

      expect(await settle(linkId2, payId2, totalMinor, payment.currency)).toBe(
        "double_paid",
      );
      // …and a replay of that same webhook says so again, not "already".
      expect(await settle(linkId2, payId2, totalMinor, payment.currency)).toBe(
        "double_paid",
      );
      const { rows: conflict } = await db.admin.query<{ provider: string }>(
        "select provider from public.payment_conflicts where provider_payment_id = $1;",
        [payId2],
      );
      expect(conflict).toHaveLength(1);
      expect(conflict[0].provider).toBe("razorpay");
      const { rows: second } = await db.admin.query<{ status: string }>(
        "select status from public.order_payments where id = $1;",
        [staged[0].id],
      );
      expect(second[0].status).toBe("cancelled");
    });

    it("marks an expired link failed, and never touches a settled payment", async () => {
      const { payment, linkId } = await pendingRazorpayPayment();
      const markFailed = (id: string, status = "failed") =>
        db.admin
          .query<{ r: boolean }>(
            "select public.mark_razorpay_payment_failed($1, $2) as r;",
            [id, status],
          )
          .then((r) => r.rows[0].r);

      expect(await markFailed(linkId)).toBe(true);
      expect(await markFailed(linkId)).toBe(false);
      await expect(markFailed(linkId, "bogus")).rejects.toThrow(
        /Invalid terminal payment status/,
      );

      const again = await pendingRazorpayPayment();
      expect(
        await settle(
          again.linkId,
          `pay_${crypto.randomUUID().replaceAll("-", "")}`,
          again.totalMinor,
          again.payment.currency,
        ),
      ).toBe("settled");
      expect(await markFailed(again.linkId)).toBe(false);
      expect(payment.payment_id).not.toBe(again.payment.payment_id);
    });

    describe("external refunds (20261217090000)", () => {
      const recordExternal = (
        razorpayPaymentId: string,
        refundId: string,
        minor: number,
      ) =>
        db.admin
          .query<{ r: string }>(
            "select public.record_external_razorpay_refund($1, $2, $3) as r;",
            [razorpayPaymentId, refundId, minor],
          )
          .then((r) => r.rows[0].r);

      async function settledPayment() {
        const s = await pendingRazorpayPayment();
        const payId = `pay_${crypto.randomUUID().replaceAll("-", "")}`;
        expect(
          await settle(s.linkId, payId, s.totalMinor, s.payment.currency),
        ).toBe("settled");
        return { ...s, payId };
      }

      it("records a dashboard refund against the settled payment, once", async () => {
        const { payment, payId } = await settledPayment();
        const refundId = `rfnd_${crypto.randomUUID().replaceAll("-", "")}`;
        expect(await recordExternal(payId, refundId, 500)).toBe("recorded");
        expect(await recordExternal(payId, refundId, 500)).toBe("already");

        const { rows } = await db.admin.query<{
          amount: string;
          currency: string;
          status: string;
          reason: string;
          refunded_at: string | null;
        }>(
          "select amount, currency, status, reason, refunded_at from public.payment_refunds where razorpay_refund_id = $1;",
          [refundId],
        );
        expect(rows).toHaveLength(1);
        expect(Number(rows[0].amount)).toBe(5);
        expect(rows[0].currency).toBe(payment.currency);
        expect(rows[0].status).toBe("succeeded");
        expect(rows[0].reason).toMatch(/outside Tableside/);
        expect(rows[0].refunded_at).not.toBeNull();
      });

      it("answers exceeds, and records nothing, when the refund is larger than the payment", async () => {
        const { payId } = await settledPayment();
        const refundId = `rfnd_${crypto.randomUUID().replaceAll("-", "")}`;
        expect(await recordExternal(payId, refundId, 99999999)).toBe("exceeds");
        const { rows } = await db.admin.query(
          "select id from public.payment_refunds where razorpay_refund_id = $1;",
          [refundId],
        );
        expect(rows).toHaveLength(0);
      });

      it("answers unknown for a payment Tableside never settled", async () => {
        expect(
          await recordExternal(
            `pay_${crypto.randomUUID().replaceAll("-", "")}`,
            `rfnd_${crypto.randomUUID().replaceAll("-", "")}`,
            1000,
          ),
        ).toBe("unknown");
      });

      it("can't be called by a diner — the webhook records, nobody else", async () => {
        const { f } = await settledPayment();
        await expect(
          db.asUser(f.customerUserId, (c) =>
            c.query(
              "select public.record_external_razorpay_refund('pay_x', 'rfnd_x', 100);",
            ),
          ),
        ).rejects.toThrow(/permission denied/);
      });
    });

    describe("refund flow (20261218090000)", () => {
      async function settledRefundable() {
        const f = await fullOrderFixture(db);
        const { ownerId } = await razorpayRestaurant(f);
        const { rows: started } = await startOrder(
          f.customerUserId,
          f.orderId,
          1,
        );
        const payment = started[0];
        const linkId = `plink_${crypto.randomUUID().replaceAll("-", "")}`;
        await db.asUser(f.customerUserId, (c) =>
          c.query("select public.attach_razorpay_payment_link($1, $2, $3);", [
            payment.payment_id,
            linkId,
            "https://rzp.io/l/test",
          ]),
        );
        const payId = `pay_${crypto.randomUUID().replaceAll("-", "")}`;
        expect(
          await settle(
            linkId,
            payId,
            Math.round(Number(payment.total_amount) * 100),
            payment.currency,
          ),
        ).toBe("settled");
        return { f, ownerId, payment, payId };
      }

      const startRefund = (
        userId: string,
        paymentId: string,
        amount: number | null = null,
      ) =>
        db.asUser(userId, (c) =>
          c.query<{
            refund_id: string;
            provider: string;
            razorpay_payment_id: string;
            amount: string;
          }>("select * from public.start_refund($1, $2, $3);", [
            paymentId,
            amount,
            "Guest asked for their money back",
          ]),
        );

      it("starts a refund on the razorpay provider, as a pending row", async () => {
        const { ownerId, payment, payId } = await settledRefundable();
        const { rows } = await startRefund(ownerId, payment.payment_id, 5);
        expect(rows[0].provider).toBe("razorpay");
        expect(rows[0].razorpay_payment_id).toBe(payId);
        expect(Number(rows[0].amount)).toBe(5);

        const { rows: refundRows } = await db.admin.query<{
          status: string;
          razorpay_refund_id: string | null;
        }>(
          "select status, razorpay_refund_id from public.payment_refunds where id = $1;",
          [rows[0].refund_id],
        );
        expect(refundRows[0].status).toBe("pending");
        expect(refundRows[0].razorpay_refund_id).toBeNull();
      });

      it("refuses a refund started by the diner who paid", async () => {
        const { f, payment } = await settledRefundable();
        await expect(
          startRefund(f.customerUserId, payment.payment_id, 5),
        ).rejects.toThrow(/REFUND_FORBIDDEN/);
      });

      it("attaches the Razorpay refund id and settles it from the webhook", async () => {
        const { f, ownerId, payment } = await settledRefundable();
        const { rows } = await startRefund(ownerId, payment.payment_id, 5);
        const refundId = rows[0].refund_id;
        const razorpayRefundId = `rfnd_${crypto
          .randomUUID()
          .replaceAll("-", "")}`;

        const attach = (userId: string, status: string) =>
          db
            .asUser(userId, (c) =>
              c.query<{ r: string }>(
                "select public.attach_refund_razorpay_id($1, $2, $3) as r;",
                [refundId, razorpayRefundId, status],
              ),
            )
            .then((r) => r.rows[0].r);

        // Creation usually reports pending; the row keeps the id.
        expect(await attach(ownerId, "pending")).toBe("pending");
        // A diner can't attach anything to anyone's refund.
        await expect(attach(f.customerUserId, "processed")).rejects.toThrow(
          /REFUND_FORBIDDEN/,
        );

        const markSettled = (status: string) =>
          db.admin
            .query<{ r: boolean }>(
              "select public.mark_razorpay_refund_settled($1, $2) as r;",
              [razorpayRefundId, status],
            )
            .then((r) => r.rows[0].r);

        expect(await markSettled("succeeded")).toBe(true);
        expect(await markSettled("succeeded")).toBe(true);
        // Never downgraded by a late failure event.
        expect(await markSettled("failed")).toBe(true);

        const { rows: refundRows } = await db.admin.query<{
          status: string;
          refunded_at: string | null;
        }>(
          "select status, refunded_at from public.payment_refunds where id = $1;",
          [refundId],
        );
        expect(refundRows[0].status).toBe("succeeded");
        expect(refundRows[0].refunded_at).not.toBeNull();

        // And an id nobody knows is a quiet false, not an error.
        expect(
          await db.admin
            .query<{ r: boolean }>(
              "select public.mark_razorpay_refund_settled('rfnd_nope', 'succeeded') as r;",
            )
            .then((r) => r.rows[0].r),
        ).toBe(false);
      });
    });
  });
});
