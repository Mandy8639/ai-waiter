import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertCircle, QrCode, ShoppingBag, Users } from "lucide-react";
import { AskWaiterButton } from "@/components/customer/ask-waiter-card";
import { isChefEnabled } from "@/lib/chef/feature";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { formatPrice } from "@/lib/format/price";
import { DeleteButton } from "@/components/dashboard/delete-button";
import { CartLineItem } from "@/components/customer/cart-line-item";
import { PlaceOrderForm } from "@/components/customer/place-order-form";
import {
  getPublicOrderSettings,
  getPublicRestaurantBySlug,
} from "@/lib/customer/restaurant";
import { getActiveCustomerSession } from "@/lib/customer/session";
import { getCart } from "@/lib/cart/get-cart";
import { gstSplit, taxForSubtotal } from "@/lib/orders/gst";
import { getKitchenStatus } from "@/lib/kitchen/busy-queries";
import { clearCart } from "@/lib/cart/actions";
import { getPickupOptions } from "@/lib/pickup/queries";
import { getDinerRewardState } from "@/lib/guests/reward-queries";
import { RewardCodeForm } from "@/components/customer/reward-code-form";
import { PRIVATE_PAGE_ROBOTS } from "@/lib/seo/metadata";
import {
  getTableGroupLines,
  getTableGroupState,
} from "@/lib/table-groups/queries";
import {
  groupSections,
  memberLabel,
  othersList,
  type GroupLine,
} from "@/lib/table-groups/core";
import { OrderTogetherCard } from "@/components/customer/order-together-card";
import { GroupLiveRefresh } from "@/components/customer/group-live-refresh";
import { LeaveGroupButton } from "@/components/customer/leave-group-button";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ restaurantSlug: string }>;
}) {
  const { restaurantSlug } = await params;
  const restaurant = await getPublicRestaurantBySlug(restaurantSlug);
  return {
    title: restaurant ? `Cart — ${restaurant.name}` : "Cart",
    robots: PRIVATE_PAGE_ROBOTS,
  };
}

export default async function CartPage({
  params,
}: {
  params: Promise<{ restaurantSlug: string }>;
}) {
  const { restaurantSlug } = await params;
  const restaurant = await getPublicRestaurantBySlug(restaurantSlug);

  if (!restaurant) {
    notFound();
  }

  const session = await getActiveCustomerSession();
  const price = (amount: number) => formatPrice(amount, restaurant.currency);

  if (!session || session.restaurantId !== restaurant.id) {
    return (
      <EmptyState
        icon={<QrCode />}
        title="Scan the code on your table"
        description="Your order is tied to your table. Scan its QR code to start one."
      >
        <Link
          href={`/r/${restaurantSlug}`}
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          Back to {restaurant.name}
        </Link>
      </EmptyState>
    );
  }

  const [cart, orderSettings, kitchen, pickup, group, rewardState] =
    await Promise.all([
      getCart(restaurant.id, session.id),
      getPublicOrderSettings(restaurant.id),
      getKitchenStatus(restaurant.id),
      getPickupOptions(),
      getTableGroupState(),
      getDinerRewardState(),
    ]);

  // Ordering together (20261129090000): in a group, the page shows the
  // whole table's order; everyone else may be offered one to start or join.
  const groupLines =
    group.kind === "member" ? await getTableGroupLines(restaurant.id) : [];
  const inGroup = group.kind === "member";
  const lineCount = inGroup ? groupLines.length : cart.lines.length;
  const hasUnavailable = inGroup
    ? groupLines.some((line) => !line.stillAvailable)
    : cart.hasUnavailableItems;
  const subtotal = inGroup
    ? groupLines.reduce((sum, line) => sum + line.lineTotal, 0)
    : cart.subtotal;
  // Growth Suite A2: a welcome code's discount comes off before tax,
  // exactly as submit_order() prices it. Shared table orders don't
  // redeem codes (the code belongs to one guest), so group carts skip it.
  const rewardDiscount = inGroup ? 0 : (cart.reward?.discount ?? 0);
  // Tax mirrors submit_order() on the post-reward subtotal: added on
  // top, or extracted when the restaurant prices GST-inclusive.
  const { taxAmount, total } = taxForSubtotal(
    subtotal - rewardDiscount,
    cart.taxRate,
    cart.taxInclusive,
  );

  const canPlaceOrder =
    restaurant.isActive &&
    orderSettings.acceptingOrders &&
    !kitchen.paused &&
    lineCount > 0 &&
    !hasUnavailable;

  const itemCount = (inGroup ? groupLines : cart.lines).reduce(
    (sum, line) => sum + line.quantity,
    0,
  );

  const togetherCard =
    group.kind === "can_join" ? (
      <OrderTogetherCard
        mode="join"
        groupId={group.groupId}
        startedBy={othersList(group.members) || "Someone"}
      />
    ) : group.kind === "none" ? (
      <OrderTogetherCard mode="start" />
    ) : null;

  const notices = [
    !restaurant.isActive &&
      "This restaurant is currently unavailable. You can still review or clear your order, but new items can't be added right now.",
    hasUnavailable &&
      (inGroup
        ? "One or more dishes in your table's order are no longer available — whoever added them needs to remove them."
        : "One or more dishes in your order are no longer available — please remove them."),
    restaurant.isActive &&
      !orderSettings.acceptingOrders &&
      "The kitchen isn't taking new orders right now. You can still review or clear your order.",
    // Busy mode's pause. Its wording (with how long) is already in the
    // banner at the top of the page; this says what it means for the cart.
    restaurant.isActive &&
      orderSettings.acceptingOrders &&
      kitchen.paused &&
      "New orders are paused for a little while. Your order is saved here, so you can place it as soon as the kitchen opens again.",
  ].filter((notice): notice is string => Boolean(notice));

  if (!inGroup && cart.lines.length === 0) {
    return (
      <div className="flex flex-1 flex-col gap-6">
        {togetherCard}
        <EmptyState
          icon={<ShoppingBag />}
          title="Your order is empty"
          description={`Browse the menu, or ask the ${isChefEnabled(restaurantSlug) ? "Chef" : "waiter"} for a suggestion — dishes you add will show up here.`}
        >
          <Link
            href={`/r/${restaurantSlug}/menu`}
            className={buttonVariants({ size: "lg" })}
          >
            Browse the menu
          </Link>
          <AskWaiterButton
            prompt="What do you recommend?"
            chefLabel="Ask the Chef"
          >
            Ask the waiter
          </AskWaiterButton>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-6">
      {inGroup ? (
        <div className="flex flex-col gap-1">
          <GroupLiveRefresh groupId={group.groupId} />
          <h1 className="type-title flex items-center gap-2">
            <Users className="text-primary size-6" aria-hidden />
            Your table&apos;s order
          </h1>
          <p className="type-body-sm text-muted-foreground">
            {othersList(group.members)
              ? `Shared with ${othersList(group.members)}`
              : "Shared order · others at your table can join from their phones"}
            {" · "}
            {itemCount} {itemCount === 1 ? "item" : "items"}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <h1 className="type-title">Your order</h1>
          <p className="type-body-sm text-muted-foreground">
            {itemCount} {itemCount === 1 ? "item" : "items"} · review and place
            it when you&apos;re ready
          </p>
        </div>
      )}

      {notices.map((notice) => (
        <p
          key={notice}
          role="alert"
          className="border-destructive/30 bg-destructive/5 type-body-sm flex items-start gap-2 rounded-xl border px-4 py-3"
        >
          <AlertCircle
            className="text-destructive mt-0.5 size-4 shrink-0"
            aria-hidden="true"
          />
          {notice}
        </p>
      ))}

      {inGroup ? (
        groupSections(group.members, groupLines).map((section) => (
          <section
            key={section.member.position}
            aria-label={`${memberLabel(section.member)}: dishes`}
            className="flex flex-col gap-3"
          >
            <h2 className="type-label flex items-baseline justify-between gap-2">
              <span>{memberLabel(section.member)}</span>
              {section.subtotal > 0 && (
                <span className="type-price text-muted-foreground">
                  {price(section.subtotal)}
                </span>
              )}
            </h2>
            {section.member.isMe ? (
              cart.lines.length > 0 ? (
                <ul className="flex flex-col gap-3">
                  {cart.lines.map((line) => (
                    <CartLineItem
                      key={line.id}
                      line={line}
                      currency={restaurant.currency}
                    />
                  ))}
                </ul>
              ) : (
                <p className="type-body-sm text-muted-foreground">
                  Nothing yet.{" "}
                  <Link
                    href={`/r/${restaurantSlug}/menu`}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    Add dishes
                  </Link>
                </p>
              )
            ) : section.lines.length > 0 ? (
              <ul className="bg-card flex flex-col divide-y rounded-xl border">
                {section.lines.map((line) => (
                  <OtherMemberLine key={line.id} line={line} price={price} />
                ))}
              </ul>
            ) : (
              <p className="type-body-sm text-muted-foreground">
                Still choosing.
              </p>
            )}
          </section>
        ))
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Dishes in your order">
          {cart.lines.map((line) => (
            <CartLineItem
              key={line.id}
              line={line}
              currency={restaurant.currency}
            />
          ))}
        </ul>
      )}

      <section
        aria-label="Order total"
        className="mk-ticket shadow-float flex flex-col gap-4 p-5"
      >
        <dl className="type-body-sm flex flex-col gap-2">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="type-price">{price(subtotal)}</dd>
          </div>
          {rewardDiscount > 0 && cart.reward && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">
                Welcome reward ({cart.reward.code})
              </dt>
              <dd className="type-price">−{price(rewardDiscount)}</dd>
            </div>
          )}
          {cart.taxRate > 0 &&
            (cart.gstSplit ? (
              <>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">
                    Estimated CGST ({((cart.taxRate * 100) / 2).toFixed(2)}%)
                    {cart.taxInclusive ? " (included)" : ""}
                  </dt>
                  <dd className="type-price">
                    {price(gstSplit(taxAmount).cgst)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">
                    Estimated SGST ({((cart.taxRate * 100) / 2).toFixed(2)}%)
                    {cart.taxInclusive ? " (included)" : ""}
                  </dt>
                  <dd className="type-price">
                    {price(gstSplit(taxAmount).sgst)}
                  </dd>
                </div>
              </>
            ) : (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">
                  Estimated tax ({(cart.taxRate * 100).toFixed(2)}%)
                </dt>
                <dd className="type-price">{price(taxAmount)}</dd>
              </div>
            ))}
          <div className="flex justify-between border-t border-dashed pt-3 text-base">
            <dt className="font-semibold">Total</dt>
            <dd className="type-price text-lg">{price(total)}</dd>
          </div>
        </dl>
        <div className="flex flex-col gap-4 font-sans">
          {!inGroup && (
            <RewardCodeForm
              reward={cart.reward}
              points={rewardState?.points ?? 0}
              currency={restaurant.currency}
            />
          )}

          <PlaceOrderForm
            restaurantSlug={restaurantSlug}
            disabled={!canPlaceOrder}
            allowCustomerNotes={orderSettings.allowCustomerNotes}
            pickup={pickup.isCounter && !inGroup ? pickup : undefined}
            group={inGroup}
          />
        </div>{" "}
        {inGroup && (
          <p className="type-caption text-muted-foreground text-center">
            Anyone at the table can send it. Everyone sees the order once
            it&apos;s sent.
          </p>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={`/r/${restaurantSlug}/menu`}
          className={buttonVariants({ variant: "outline" })}
        >
          Add more dishes
        </Link>
        {inGroup ? (
          <LeaveGroupButton />
        ) : (
          <DeleteButton
            onDelete={clearCart}
            confirmTitle="Clear your order?"
            confirmDescription="This removes every dish from your order. This can't be undone."
            triggerLabel="Clear order"
          />
        )}
      </div>

      {togetherCard}
    </div>
  );
}

/** Someone else's dish in the shared order: visible, not editable. */
function OtherMemberLine({
  line,
  price,
}: {
  line: GroupLine;
  price: (amount: number) => string;
}) {
  const extras = [...line.modifiers, line.notes].filter(Boolean).join(" · ");
  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p
          className={
            "type-body-sm font-medium " +
            (line.stillAvailable ? "" : "text-destructive line-through")
          }
        >
          {line.quantity > 1 && `${line.quantity} × `}
          {line.name}
        </p>
        {extras && (
          <p className="type-caption text-muted-foreground truncate">
            {extras}
          </p>
        )}
      </div>
      <span className="type-price shrink-0 text-sm">
        {price(line.lineTotal)}
      </span>
    </li>
  );
}
