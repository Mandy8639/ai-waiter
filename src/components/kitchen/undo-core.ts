import { STATUS_LABELS, type OrderStatus } from "@/lib/orders/status";

/**
 * Undo on the kitchen board: a status tap waits this long before it is
 * sent, with an Undo button on screen. A busy pass mis-taps ("Ready" on
 * the wrong ticket), and the status machine only moves forward, so the
 * one moment a tap can be taken back is before it leaves the tablet.
 *
 * Long enough to notice the wrong ticket moved; short enough that the
 * floor isn't kept waiting for "ready".
 */
export const UNDO_WINDOW_MS = 5_000;

/**
 * Two targets go straight through, with no window:
 *
 * - Cancelling already asks "are you sure?" in its own dialog.
 * - Served is the last tap of an order's life, and the one most likely
 *   to be followed by the cook turning away from the screen — which is
 *   exactly how a held tap dies with the page (2026-12-13, Demo Café
 *   Order #11: two "Mark served" taps showed the undo bar, the board
 *   was left/reloaded inside the window, and the order never served —
 *   so its loyalty points and review request never happened either).
 *   A mis-tapped Served costs little (the food has already left the
 *   kitchen; the card simply closes), while a silently lost one leaves
 *   the order open forever. Every forward move before it still gets
 *   the window.
 */
export function offersUndo(target: OrderStatus): boolean {
  return target !== "cancelled" && target !== "served";
}

export function undoMessage(
  orderNumber: number | undefined,
  target: OrderStatus,
) {
  const order = orderNumber === undefined ? "Order" : `Order #${orderNumber}`;
  return `${order} → ${STATUS_LABELS[target]}`;
}

/**
 * A tap waiting out its undo window, written to the tablet's storage
 * (see kitchen-board.tsx). Only one tap can wait at a time, so one
 * slot per restaurant is the whole design. If the page dies mid-window
 * — closed, reloaded, crashed — the tap is still here on the next
 * board load and is sent then; if it had in fact already been sent,
 * the server's state machine refuses the repeat and the board resyncs
 * to the truth, so a survivor can never apply twice.
 */
export interface HeldTap {
  orderId: string;
  target: OrderStatus;
}

/** Same per-restaurant key shape as the board's station choice. */
export function heldTapStorageKey(restaurantId: string): string {
  return `tableside.kitchen.held-tap.${restaurantId}`;
}

const ORDER_STATUSES: readonly OrderStatus[] = [
  "pending",
  "confirmed",
  "preparing",
  "ready",
  "served",
  "cancelled",
];

export function serializeHeldTap(tap: HeldTap): string {
  return JSON.stringify(tap);
}

/** Anything that isn't exactly a held tap this code wrote reads as none. */
export function parseHeldTap(raw: string | null): HeldTap | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { orderId, target } = parsed as {
    orderId?: unknown;
    target?: unknown;
  };
  if (typeof orderId !== "string" || orderId.length === 0) return null;
  if (
    typeof target !== "string" ||
    !ORDER_STATUSES.includes(target as OrderStatus)
  ) {
    return null;
  }
  return { orderId, target: target as OrderStatus };
}
