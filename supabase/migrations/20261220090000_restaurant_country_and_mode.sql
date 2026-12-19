-- Restaurant country + owner-controlled basic mode (Dec 2026).
--
-- Two onboarding gaps made a self-served restaurant impossible outside the
-- US defaults:
--
-- 1. restaurants.country had NO writer anywhere in the app: onboarding's
--    create_restaurant took no country, and the settings profile schema had
--    no country field. The Razorpay panel (Phase 1) renders only for
--    country = 'IN', a state no UI-created restaurant could ever reach —
--    the India test restaurant needed a manual SQL update.
-- 2. basic_mode could only be turned off by the platform: the
--    restaurants_guard_billing_columns trigger (20261125090000) forces it
--    on at insert and refuses authenticated changes. In basic mode the
--    payments surfaces redirect away, so an owner could never enable
--    online payments themselves.
--
-- This migration adds the two writers, both following the codebase's
-- existing patterns: create_restaurant is versioned by dropping the old
-- signature (as get_public_payment_settings was in 20261216090000), and the
-- mode flip is a security-definer RPC with an explicit owner check (as the
-- payment link/unlink functions are). The guard trigger itself is NOT
-- touched: direct authenticated updates of basic_mode, billing_exempt and
-- trial_ends_at still raise, and billing_exempt stays platform-only — a
-- mode flip never starts or stops a charge.
--
-- The create_restaurant body below is the CURRENT one — the hardened
-- version from 20260912100000 (which refuses anonymous diner identities),
-- NOT the August original — with p_country added to the insert and the
-- signature. Its grants mirror 20261017090000 (authenticated +
-- service_role; revoked from public and anon). An earlier draft of this
-- migration rebuilt the function from the August body and silently
-- reverted the anonymous-caller refusal; CI's
-- create-restaurant-anonymous suite caught it. When versioning a
-- function, always start from its latest definition.

-- ── create_restaurant v2: p_country ─────────────────────────────────────

drop function public.create_restaurant(text, text, text, text, text);

create function public.create_restaurant(
  p_name text,
  p_slug text,
  p_description text default null,
  p_timezone text default 'America/New_York',
  p_currency text default 'USD',
  p_country text default null
)
returns public.restaurants
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_restaurant public.restaurants;
  v_user_id uuid := auth.uid();
  v_is_anonymous boolean;
begin
  if v_user_id is null then
    raise exception 'create_restaurant requires an authenticated user' using errcode = '28000';
  end if;

  -- Carried over verbatim from 20260912100000: a diner's anonymous guest
  -- session must not be able to create a restaurant it can never sign in
  -- to again. Reads auth.users.is_anonymous — the server's own record,
  -- not a claim the caller can shape.
  select u.is_anonymous into v_is_anonymous
  from auth.users u
  where u.id = v_user_id;

  if coalesce(v_is_anonymous, false) then
    raise exception 'RESTAURANT_ANONYMOUS_CALLER: a restaurant needs a real account, not a guest session'
      using errcode = '42501';
  end if;

  insert into public.restaurants (name, slug, description, timezone, currency, country)
  values (
    p_name,
    p_slug,
    p_description,
    coalesce(p_timezone, 'America/New_York'),
    coalesce(p_currency, 'USD'),
    p_country
  )
  returning * into v_restaurant;

  insert into public.restaurant_settings (restaurant_id)
  values (v_restaurant.id);

  -- Hardcoded 'owner', exactly as v1: role never comes from the caller.
  insert into public.restaurant_users (restaurant_id, user_id, role)
  values (v_restaurant.id, v_user_id, 'owner');

  return v_restaurant;
end;
$$;

comment on function public.create_restaurant(text, text, text, text, text, text) is
  'Transactionally creates a restaurant + its settings row + an owner membership for the calling user. The only supported path for restaurant creation — role is always ''owner'' and always auth.uid(), never client-supplied. Refuses anonymous (diner) identities: a restaurant owned by a guest session could never be signed in to again. v3 (20261220090000) adds p_country; NULL keeps the column unset, as before.';

revoke execute on function public.create_restaurant(text, text, text, text, text, text) from public, anon;
grant execute on function public.create_restaurant(text, text, text, text, text, text) to authenticated, service_role;

-- ── set_basic_mode: the owner turns full mode on or off ─────────────────

create function public.set_basic_mode(
  p_restaurant_id uuid,
  p_basic_mode boolean
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'set_basic_mode requires an authenticated user' using errcode = '28000';
  end if;

  -- Owner only. Managers run the restaurant day to day, but the mode
  -- decides whether money surfaces exist at all — that stays with the
  -- person who owns the account, like the payment-account link functions.
  if not exists (
    select 1
    from public.restaurant_users
    where restaurant_id = p_restaurant_id
      and user_id = v_user_id
      and role = 'owner'
  ) then
    raise exception 'only the restaurant owner can change the restaurant mode'
      using errcode = '42501';
  end if;

  -- ONLY basic_mode. billing_exempt and trial_ends_at are not touched:
  -- flipping mode never starts or stops a subscription charge.
  update public.restaurants
  set basic_mode = p_basic_mode
  where id = p_restaurant_id;
end;
$$;

comment on function public.set_basic_mode(uuid, boolean) is
  'Owner-only switch for restaurants.basic_mode. Exists because the billing-columns guard trigger refuses authenticated updates by design; this definer function is the one deliberate door, and it moves nothing else.';

revoke execute on function public.set_basic_mode(uuid, boolean) from public, anon;
grant execute on function public.set_basic_mode(uuid, boolean) to authenticated, service_role;
