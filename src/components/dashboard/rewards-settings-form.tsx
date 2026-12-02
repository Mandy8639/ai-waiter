"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/dashboard/native-select";
import { formatPrice } from "@/lib/format/price";
import {
  saveGuestRewardSettings,
  type RewardSettingsState,
} from "@/lib/guests/reward-actions";
import type {
  GuestRewardStats,
  RewardMenuOptions,
} from "@/lib/guests/reward-queries";

const initialState: RewardSettingsState = {};

/**
 * What the welcome reward is, and how fast points add up (Growth
 * Suite A2). The server action re-checks the dish and category
 * against this restaurant's own menu; this form only keeps the two
 * shapes — one dish, or a category with a cap — from being mixed up.
 */
export function RewardsSettingsForm({
  restaurantId,
  stats,
  options,
  currency,
}: {
  restaurantId: string;
  stats: GuestRewardStats;
  options: RewardMenuOptions;
  currency: string;
}) {
  const [state, formAction, pending] = useActionState(
    saveGuestRewardSettings.bind(null, restaurantId),
    initialState,
  );
  const [kind, setKind] = useState(stats.kind);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="type-label">The free item is</legend>
        <label className="type-body-sm flex items-center gap-2">
          <input
            type="radio"
            name="kind"
            value="dish"
            checked={kind === "dish"}
            onChange={() => setKind("dish")}
          />
          One specific dish
        </label>
        <label className="type-body-sm flex items-center gap-2">
          <input
            type="radio"
            name="kind"
            value="category_cap"
            checked={kind === "category_cap"}
            onChange={() => setKind("category_cap")}
          />
          Anything in a category, up to a price
        </label>
      </fieldset>

      {kind === "dish" ? (
        <label className="flex flex-col gap-1.5">
          <span className="type-label">Free dish</span>
          <NativeSelect
            name="dishId"
            defaultValue={stats.menuItemId ?? ""}
            required
          >
            <option value="" disabled>
              Choose a dish
            </option>
            {options.dishes.map((dish) => (
              <option key={dish.id} value={dish.id}>
                {dish.name} — {formatPrice(dish.price, currency)}
              </option>
            ))}
          </NativeSelect>
        </label>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row">
          <label className="flex flex-1 flex-col gap-1.5">
            <span className="type-label">Category</span>
            <NativeSelect
              name="categoryId"
              defaultValue={stats.categoryId ?? ""}
              required
            >
              <option value="" disabled>
                Choose a category
              </option>
              {options.categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="type-label">Up to</span>
            <Input
              name="capAmount"
              type="number"
              min="0.01"
              step="0.01"
              inputMode="decimal"
              defaultValue={stats.capAmount ?? ""}
              placeholder="12.00"
              required
              className="w-28"
            />
          </label>
        </div>
      )}

      <label className="flex flex-col gap-1.5">
        <span className="type-label">Points per dollar ordered</span>
        <Input
          name="pointsPerDollar"
          type="number"
          min="0"
          max="100"
          step="0.5"
          inputMode="decimal"
          defaultValue={stats.pointsPerDollar}
          className="w-28"
        />
        <span className="type-caption text-muted-foreground">
          Points land when an order is served. Set 0 to stop points without
          turning the reward off.
        </span>
      </label>

      {state.error && (
        <p role="alert" className="text-destructive text-sm">
          {state.error}
        </p>
      )}
      {state.success && (
        <p role="status" className="text-success text-sm">
          Saved.
        </p>
      )}
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Saving…" : "Save reward settings"}
      </Button>
    </form>
  );
}
