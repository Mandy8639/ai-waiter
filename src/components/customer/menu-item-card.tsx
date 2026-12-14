import Link from "next/link";
import { Star, TrendingUp } from "lucide-react";
import type { DishHighlight } from "@/lib/menu/highlights";
import { AllergenLine } from "@/components/customer/allergen-note";
import { DietBadges } from "@/components/customer/diet-badges";
import { formatPrice } from "@/lib/format/price";
import { DishPhoto } from "@/components/customer/dish-photo";
import type { DinerImage } from "@/lib/menu-images/resolve";
import type { MenuLanguage } from "@/lib/translations/languages";

export interface MenuItemCardData {
  id: string;
  name: string;
  description: string | null;
  price: number;
  /** Resolved by resolveDinerImage() on the server; null means no photo. */
  image: DinerImage | null;
  isVegetarian: boolean;
  isVegan: boolean;
  isSpicy: boolean;
  isHalal: boolean;
  isKosher: boolean;
  /** Confirmed allergens only — never suggestions. */
  allergens: string[];
  /** Phase K: approved translations in the diner's chosen language, when there are any. */
  translatedName?: string | null;
  translatedDescription?: string | null;
  language?: MenuLanguage | null;
  /** Phase M: confirmed calories per serving, when the restaurant has confirmed them. */
  calories?: number | null;
  /** "House favorite" (starred by the restaurant) or "Most ordered" (real orders). */
  highlight?: DishHighlight | null;
}

/**
 * One dish in the menu list.
 *
 * Text-first by design: the name leads, the description supports, the
 * price and dietary labels close the card. When the restaurant has a photo
 * it takes the right-hand side at a fixed square, so a menu with some
 * photos and some without still lines up — and a menu with none (most of
 * them, today) never shows a wall of empty placeholders pretending to be
 * food.
 */
export function MenuItemCard({
  item,
  restaurantSlug,
  currency,
  menuIsAllVegetarian = false,
}: {
  item: MenuItemCardData;
  restaurantSlug: string;
  currency: string;
  /** Skip the per-card "Vegetarian" label when the page already says it once. */
  menuIsAllVegetarian?: boolean;
}) {
  const priceRow = (
    <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
      <span className="type-price text-foreground font-mono text-[0.9375rem]">
        {formatPrice(item.price, currency)}
      </span>
      {item.calories != null && (
        <span className="type-body-sm text-muted-foreground">
          {item.calories} kcal
        </span>
      )}
      <DietBadges
        isVegetarian={item.isVegetarian}
        isVegan={item.isVegan}
        isSpicy={item.isSpicy}
        isHalal={item.isHalal}
        isKosher={item.isKosher}
        hideVegetarian={menuIsAllVegetarian}
        language={item.language}
      />
    </div>
  );

  const heading = (
    <>
      {item.highlight && (
        <span className="type-caption text-primary inline-flex items-center gap-1 font-medium">
          {item.highlight === "house_favorite" ? (
            <>
              <Star className="size-3 fill-current" aria-hidden="true" />
              House favorite
            </>
          ) : (
            <>
              <TrendingUp className="size-3" aria-hidden="true" />
              Most ordered
            </>
          )}
        </span>
      )}
      <h3 className="type-dish text-foreground group-hover:text-primary transition-colors">
        {item.name}
      </h3>
      {item.translatedName && item.translatedName !== item.name && (
        <p
          lang={item.language ?? undefined}
          className="type-body-sm text-foreground/80 -mt-1"
        >
          {item.translatedName}
        </p>
      )}
      {(item.translatedDescription ?? item.description) && (
        <p
          lang={
            item.translatedDescription
              ? (item.language ?? undefined)
              : undefined
          }
          className="type-body-sm text-muted-foreground line-clamp-2"
        >
          {item.translatedDescription ?? item.description}
        </p>
      )}
      <AllergenLine allergens={item.allergens} language={item.language} />
    </>
  );

  // Photo first when the restaurant has a real photo: the dish leads and
  // the text supports (redesign spec section 6). No photo, no theatre —
  // the text-first row below never fakes a placeholder (DESIGN_SYSTEM
  // principle 3), so photo-less menus keep the layout they were tuned for.
  if (item.image) {
    return (
      <Link
        href={`/r/${restaurantSlug}/item/${item.id}`}
        className="group bg-card shadow-card focus-visible:ring-ring/50 hover:border-foreground/15 flex flex-col overflow-hidden rounded-lg border transition-[border-color,background-color,transform] duration-150 focus-visible:ring-3 focus-visible:outline-none active:scale-[0.98]"
      >
        <DishPhoto
          image={item.image}
          alt={item.name}
          sizes="(min-width: 768px) 50vw, 100vw"
          className="aspect-[4/3] w-full"
          caption="short"
          figureClassName="w-full shrink-0"
          viewTransitionName={`dish-photo-${item.id}`}
        />
        <div className="flex flex-1 flex-col gap-1.5 p-4">
          {heading}
          {priceRow}
        </div>
      </Link>
    );
  }

  return (
    <Link
      href={`/r/${restaurantSlug}/item/${item.id}`}
      className="group bg-card shadow-card focus-visible:ring-ring/50 hover:border-foreground/15 flex gap-4 rounded-lg border p-4 transition-[border-color,background-color,transform] duration-150 focus-visible:ring-3 focus-visible:outline-none active:scale-[0.98]"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {heading}
        {priceRow}
      </div>
    </Link>
  );
}
