// The allergy a guest told the waiter goes with the order whoever sends it:
// the waiter, the guest's own button, or a friend at a shared table.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/customer/session", () => ({
  requireActiveCustomerSession: async () => ({
    ok: true,
    session: { id: "me" },
  }),
}));
vi.mock("@/lib/orders/rate-limit", () => ({
  isOrderSubmissionRateLimited: async () => false,
}));
vi.mock("@/lib/push/dispatch", () => ({ scheduleOrderPush: vi.fn() }));
vi.mock("@/lib/pos/clover/deliver", () => ({
  scheduleCloverDelivery: vi.fn(),
}));
vi.mock("@/lib/pickup/queries", () => ({ pickupRpc: vi.fn() }));
const reportError = vi.fn();
vi.mock("@/lib/observability/report", () => ({
  reportError: (...a: unknown[]) => reportError(...a),
}));
const getUserMessages = vi.fn();
vi.mock("@/lib/ai/conversation", () => ({
  getUserMessages: (...a: unknown[]) => getUserMessages(...a),
}));
const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc }),
}));

// A chainable stand-in for the service-role client: each table answers once
// per call, in order.
const answers: Record<string, unknown[]> = {};
const filters: [string, string, unknown][] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit"]) q[m] = () => q;
      for (const m of ["eq", "in"])
        q[m] = (column: string, value: unknown) => {
          filters.push([table, column, value]);
          return q;
        };
      q.then = (done: (v: unknown) => unknown) =>
        done(answers[table]?.shift() ?? { data: [], error: null });
      return q;
    },
  }),
}));

import { submitOrder } from "@/lib/orders/submit-order";
import { submitTableGroupOrder } from "@/lib/table-groups/actions";

const sentNote = () =>
  (rpc.mock.calls[0][1] as { p_customer_note: string | null }).p_customer_note;

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(answers)) delete answers[k];
  filters.length = 0;
  rpc.mockResolvedValue({ data: { id: "order-1" }, error: null });
});

describe("submitOrder", () => {
  it("adds the allergy ahead of the guest's own note", async () => {
    getUserMessages.mockResolvedValue(["I'm allergic to nuts", "One curry"]);
    expect(await submitOrder("key-1", "extra napkins")).toEqual({
      orderId: "order-1",
    });
    expect(getUserMessages).toHaveBeenCalledWith("me");
    expect(sentNote()).toBe(
      `ALLERGY: Tree nuts. Guest said "I'm allergic to nuts"\nextra napkins`,
    );
  });

  it("sends the order as before for a guest without one", async () => {
    getUserMessages.mockResolvedValue(["One curry"]);
    await submitOrder("key-2");
    expect(sentNote()).toBeNull();
  });

  it("still takes the order if the chat can't be read, and reports it", async () => {
    getUserMessages.mockRejectedValue(new Error("down"));
    expect(await submitOrder("key-3", "extra napkins")).toEqual({
      orderId: "order-1",
    });
    expect(sentNote()).toBe("extra napkins");
    expect(reportError).toHaveBeenCalled();
  });
});

describe("submitTableGroupOrder", () => {
  it("carries a friend's allergy, reading only this table's guests", async () => {
    answers.table_group_members = [
      { data: [{ group_id: "g1" }], error: null },
      { data: [{ session_id: "me" }, { session_id: "friend" }], error: null },
    ];
    answers.ai_conversation_messages = [
      {
        data: [
          { customer_session_id: "me", content: "One chai" },
          {
            customer_session_id: "friend",
            content: "I have a dairy allergy",
          },
        ],
        error: null,
      },
    ];
    await submitTableGroupOrder("key-4");
    expect(sentNote()).toContain("ALLERGY: Dairy");
    expect(filters).toContainEqual(["table_group_members", "session_id", "me"]);
    expect(filters).toContainEqual([
      "ai_conversation_messages",
      "customer_session_id",
      ["me", "friend"],
    ]);
  });

  it("falls back to the sender's own if the table can't be read", async () => {
    answers.table_group_members = [{ data: null, error: new Error("down") }];
    getUserMessages.mockResolvedValue(["I'm allergic to nuts"]);
    await submitTableGroupOrder("key-5");
    expect(sentNote()).toContain("ALLERGY: Tree nuts");
    expect(reportError).toHaveBeenCalled();
  });
});
