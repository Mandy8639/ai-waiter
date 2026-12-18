-- get_public_payment_settings() names the provider too.
--
-- The guest pay panels have always said "Opening Stripe…" while the
-- payment opens — including at Square restaurants, where it opens
-- Square. The panels can only say the right name if the settings they
-- already read carry it, so the function returns the restaurant's card
-- provider (restaurant_card_provider(), the same answer the checkout
-- actions branch on) alongside can_take_card.
--
-- CREATE OR REPLACE cannot change a return type, so the function is
-- dropped and recreated; its grants are reapplied exactly as they
-- stand (20261017090000). The body is the 20261215090000 version with
-- the provider column added.

drop function public.get_public_payment_settings(uuid);

create function public.get_public_payment_settings(
  target_restaurant_id uuid
)
returns table (
  can_take_card boolean,
  tipping_enabled boolean,
  provider text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    coalesce(s.accept_card, false)
      and not r.basic_mode
      and (
        public.restaurant_card_provider(s.restaurant_id) in ('square', 'razorpay')
        or coalesce(a.charges_enabled, false)
      ) as can_take_card,
    coalesce(s.tipping_enabled, false) as tipping_enabled,
    public.restaurant_card_provider(s.restaurant_id) as provider
  from public.restaurant_settings s
  join public.restaurants r on r.id = s.restaurant_id
  left join public.restaurant_payment_accounts a
    on a.restaurant_id = s.restaurant_id
  where s.restaurant_id = target_restaurant_id
$$;

revoke execute on function public.get_public_payment_settings(uuid) from public, anon;
grant execute on function public.get_public_payment_settings(uuid) to authenticated, service_role;
