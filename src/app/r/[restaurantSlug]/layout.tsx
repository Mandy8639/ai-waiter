import Link from "next/link";
import { Bodoni_Moda } from "next/font/google";
import { notFound } from "next/navigation";
import { Receipt, ShoppingBag } from "lucide-react";
import { AiWaiterProvider } from "@/components/customer/ai-waiter";
import { TablesideLogo } from "@/components/brand/tableside-logo";
import { DinerDock } from "@/components/customer/diner-dock";
import { getPublicRestaurantBySlug } from "@/lib/customer/restaurant";
import { getActiveCustomerSession } from "@/lib/customer/session";
import { getRestaurantWifiForGuest } from "@/lib/wifi/queries";
import { GuestWifiButton } from "@/components/customer/guest-wifi-button";
import { GuestOfflineSupport } from "@/components/customer/guest-offline-support";
import { getCart } from "@/lib/cart/get-cart";
import { formatPrice } from "@/lib/format/price";
import { isAiWaiterAvailable } from "@/lib/ai/actions";
import { isChefEnabled } from "@/lib/chef/feature";
import { getKitchenStatus } from "@/lib/kitchen/busy-queries";
import { dinerNotice } from "@/lib/kitchen/busy-core";
import { getSpecialHoursNotice } from "@/lib/menus/queries";

// Editorial face for the restaurant's own name (header + hero). Loaded
// here so diner pages never pull it for UI text.
const bodoniModa = Bodoni_Moda({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["500", "600"],
});

export default async function CustomerRestaurantLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ restaurantSlug: string }>;
}) {
  const { restaurantSlug } = await params;
  // The session lookup doesn't depend on the restaurant, so the two run
  // together instead of one after another — every guest page pays for
  // each sequential database round trip in its open time.
  const [restaurant, session] = await Promise.all([
    getPublicRestaurantBySlug(restaurantSlug),
    getActiveCustomerSession(),
  ]);

  if (!restaurant) {
    notFound();
  }

  const isThisRestaurant = session && session.restaurantId === restaurant.id;
  // Everything below needs only the restaurant (and, for the cart, the
  // session id), so it all runs in one parallel round: kitchen busy mode
  // (said on every page, before anyone builds an order the kitchen can't
  // take), holidays and special hours, the seated guest's cart and wifi,
  // and the AI waiter check. The waiter check carries its own two
  // sequential lookups inside isAiWaiterAvailable; running it here keeps
  // them off the end of the chain.
  const [kitchenNotice, hoursNotice, cart, wifi, aiWaiterOn] =
    await Promise.all([
      getKitchenStatus(restaurant.id).then(dinerNotice),
      getSpecialHoursNotice(restaurant.id),
      isThisRestaurant
        ? getCart(restaurant.id, session.id)
        : Promise.resolve(null),
      // Only for a guest seated here: the function reads the restaurant
      // from their own session (20261201090000).
      isThisRestaurant ? getRestaurantWifiForGuest() : Promise.resolve(null),
      // Requires an active session (the AI waiter's tools operate on this
      // customer's own cart/orders) and the restaurant's own opt-in — see
      // docs/ai.md#restaurant-opt-in.
      isThisRestaurant
        ? isAiWaiterAvailable(restaurantSlug)
        : Promise.resolve(false),
    ]);
  const cartCount =
    cart?.lines.reduce((sum, line) => sum + line.quantity, 0) ?? 0;
  const cartTotalText = cart
    ? formatPrice(cart.total, restaurant.currency)
    : null;
  const aiWaiterAvailable = Boolean(isThisRestaurant && aiWaiterOn);

  return (
    <AiWaiterProvider
      available={aiWaiterAvailable}
      // The Chef is the waiter's face, so it only exists where the waiter does.
      chef={aiWaiterAvailable && isChefEnabled(restaurantSlug)}
      restaurantSlug={restaurantSlug}
      restaurantName={restaurant.name}
    >
      <div
        className={`${bodoniModa.variable} flex min-h-full w-full flex-1 flex-col`}
      >
        <header className="bg-background/90 supports-backdrop-filter:bg-background/75 sticky top-0 z-20 border-b backdrop-blur-md">
          <div className="mx-auto flex h-14 w-full max-w-2xl items-center justify-between gap-3 px-4 sm:px-6">
            <Link
              href={`/r/${restaurantSlug}`}
              className="flex min-w-0 items-center gap-2.5"
            >
              {restaurant.logoUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- restaurant-supplied remote URL
                <img
                  src={restaurant.logoUrl}
                  alt=""
                  width={28}
                  height={28}
                  className="size-7 shrink-0 rounded-full border object-cover"
                />
              )}
              <span className="font-display truncate text-[1.0625rem] font-semibold">
                {restaurant.name}
              </span>
            </Link>
            {isThisRestaurant && (
              <nav aria-label="Your visit" className="flex items-center gap-1">
                {wifi && (
                  <GuestWifiButton ssid={wifi.ssid} password={wifi.password} />
                )}
                <Link
                  href={`/r/${restaurantSlug}/orders`}
                  className="type-label text-muted-foreground hover:text-foreground hover:bg-muted flex h-9 items-center gap-1.5 rounded-lg px-2.5 transition-colors"
                >
                  <Receipt className="size-4" aria-hidden="true" />
                  <span>Orders</span>
                </Link>
                <Link
                  href={`/r/${restaurantSlug}/cart`}
                  aria-label={
                    cartCount > 0
                      ? `Your order, ${cartCount} ${cartCount === 1 ? "item" : "items"}`
                      : "Your order"
                  }
                  className="type-label hover:bg-muted relative flex h-9 items-center gap-1.5 rounded-lg px-2.5 transition-colors"
                >
                  <ShoppingBag className="size-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Order</span>
                  {cartCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="bg-primary text-primary-foreground type-price flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[0.6875rem]"
                    >
                      {cartCount}
                    </span>
                  )}
                </Link>
              </nav>
            )}
          </div>
        </header>
        <GuestOfflineSupport />

        {hoursNotice && (
          <div role="status" className="bg-muted text-foreground border-b">
            <p className="mx-auto w-full max-w-2xl px-4 py-2.5 text-sm font-medium sm:px-6">
              {hoursNotice}
            </p>
          </div>
        )}

        {kitchenNotice && (
          <div
            role="status"
            className="text-foreground border-b border-amber-500/40 bg-amber-500/10"
          >
            <p className="mx-auto w-full max-w-2xl px-4 py-2.5 text-sm font-medium sm:px-6">
              {kitchenNotice}
            </p>
          </div>
        )}

        {/* Bottom padding keeps the last dish clear of the floating dock. */}
        <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pt-5 pb-32 sm:px-6">
          {children}
          {/* The restaurant leads; Tableside signs the foot of the page. */}
          <footer className="mt-auto flex flex-col items-center gap-1.5 pt-12 pb-2 opacity-80">
            <span className="type-caption text-muted-foreground">
              Powered by
            </span>
            <TablesideLogo variant="horizontal-light" className="h-7 w-auto" />
          </footer>
        </main>

        {isThisRestaurant && (
          <DinerDock
            restaurantSlug={restaurantSlug}
            cartCount={cartCount}
            cartTotalText={cartTotalText}
          />
        )}
      </div>
    </AiWaiterProvider>
  );
}
