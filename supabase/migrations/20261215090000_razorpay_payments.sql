-- Razorpay, phase 1: an Indian restaurant's own account, connected.
--
-- India runs on UPI, and Stripe India cannot take UPI at all — so an
-- Indian restaurant takes card and UPI payments through Razorpay
-- instead. The shape is the one phase 1 chose for Stripe and Square
-- repeated: the charge happens on the restaurant's OWN account, money
-- settles from Razorpay straight to the restaurant's bank, and
-- Tableside never holds it. There is no platform fee on this path —
-- Tableside earns the subscription, not a cut of the till.
--
-- What a restaurant connects is its Razorpay API keys (Key Id, Key
-- Secret, and the webhook secret it sets for Tableside's webhook).
-- The secrets are stored encrypted by the app (src/lib/pos/
-- token-crypto.ts, the same envelope the POS tokens use) and are never
-- returned by any function below: the read path hands back the Key Id
-- and whether it is a test or live key, nothing more.
--
-- This migration is the plumbing only: connection storage and its
-- owner/manager gates, the provider switch, readiness, and the
-- settle/fail functions the webhook will call. The checkout and
-- webhook code that uses them lands separately, as Square's did.

-- ── The connection ───────────────────────────────────────────────────

create table public.restaurant_razorpay_connections (
  restaurant_id uuid primary key references public.restaurants (id) on delete cascade,
  -- Razorpay's public identifier for the key pair (rzp_test_… / rzp_live_…).
  key_id text not null,
  -- Encrypted with the app's token envelope; never the raw secret.
  key_secret_enc text not null,
  webhook_secret_enc text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint restaurant_razorpay_connections_key_id_valid
    check (key_id ~ '^rzp_(test|live)_[A-Za-z0-9]+$')
);

comment on table public.restaurant_razorpay_connections is
  'An Indian restaurant''s own Razorpay account, connected by its API keys. Secrets stored encrypted (app token envelope); money settles Razorpay → the restaurant''s bank, never through Tableside.';

-- The pos_credentials rule: RLS on, no policy at all, no table grants to
-- anon or authenticated. Everything below reaches this table through
-- security-definer functions that check the caller themselves.
alter table public.restaurant_razorpay_connections enable row level security;
revoke all on public.restaurant_razorpay_connections from anon, authenticated;

-- ── Linking, reading, unlinking ─────────────────────────────────────
--
-- The same shape as link_restaurant_payment_account(): the function
-- re-derives the caller's role itself rather than trusting anything
-- passed in.

create function public.link_restaurant_razorpay_account(
  p_restaurant_id uuid,
  p_key_id text,
  p_key_secret_enc text,
  p_webhook_secret_enc text
)
returns table (
  key_id text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_row public.restaurant_razorpay_connections%rowtype;
begin
  if v_user_id is null then
    raise exception 'PAYMENT_ACCOUNT_UNAUTHENTICATED: sign-in required' using errcode = '28000';
  end if;

  v_role := public.current_restaurant_role(p_restaurant_id);
  if v_role is null or v_role not in ('owner', 'manager') then
    raise exception 'PAYMENT_ACCOUNT_FORBIDDEN: insufficient role' using errcode = '42501';
  end if;

  if p_key_id !~ '^rzp_(test|live)_[A-Za-z0-9]+$' then
    raise exception 'PAYMENT_ACCOUNT_INVALID_ID: not a Razorpay key id' using errcode = '22023';
  end if;

  if coalesce(p_key_secret_enc, '') = '' or coalesce(p_webhook_secret_enc, '') = '' then
    raise exception 'RAZORPAY_KEYS_INVALID: encrypted secrets must not be empty' using errcode = '22023';
  end if;

  -- Re-linking (rotated keys, test → live) replaces the stored pair
  -- rather than erroring: the caller should not have to care which it is.
  insert into public.restaurant_razorpay_connections (
    restaurant_id, key_id, key_secret_enc, webhook_secret_enc
  ) values (
    p_restaurant_id, p_key_id, p_key_secret_enc, p_webhook_secret_enc
  )
  on conflict (restaurant_id) do update
    set key_id = excluded.key_id,
        key_secret_enc = excluded.key_secret_enc,
        webhook_secret_enc = excluded.webhook_secret_enc,
        updated_at = now()
  returning * into v_row;

  return query select v_row.key_id, v_row.created_at, v_row.updated_at;
end;
$$;

comment on function public.link_restaurant_razorpay_account(uuid, text, text, text) is
  'Connects a restaurant''s own Razorpay account by its API keys (secrets already encrypted by the app). owner/manager only; re-runnable. Returns the Key Id and timestamps, never a secret.';

revoke execute on function public.link_restaurant_razorpay_account(uuid, text, text, text) from public, anon;
grant execute on function public.link_restaurant_razorpay_account(uuid, text, text, text) to authenticated;

create function public.unlink_restaurant_razorpay_account(
  p_restaurant_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_role text;
begin
  if v_user_id is null then
    raise exception 'PAYMENT_ACCOUNT_UNAUTHENTICATED: sign-in required' using errcode = '28000';
  end if;

  v_role := public.current_restaurant_role(p_restaurant_id);
  if v_role is null or v_role not in ('owner', 'manager') then
    raise exception 'PAYMENT_ACCOUNT_FORBIDDEN: insufficient role' using errcode = '42501';
  end if;

  delete from public.restaurant_razorpay_connections
  where restaurant_id = p_restaurant_id;

  return found;
end;
$$;

comment on function public.unlink_restaurant_razorpay_account(uuid) is
  'Disconnects a restaurant''s Razorpay account. owner/manager only. The restaurant falls back to Stripe readiness (no account → no card button) until another provider is connected.';

revoke execute on function public.unlink_restaurant_razorpay_account(uuid) from public, anon;
grant execute on function public.unlink_restaurant_razorpay_account(uuid) to authenticated;

create function public.get_razorpay_connection(
  p_restaurant_id uuid
)
returns table (
  key_id text,
  key_mode text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_role text;
begin
  if v_user_id is null then
    raise exception 'PAYMENT_ACCOUNT_UNAUTHENTICATED: sign-in required' using errcode = '28000';
  end if;

  v_role := public.current_restaurant_role(p_restaurant_id);
  if v_role is null or v_role not in ('owner', 'manager') then
    raise exception 'PAYMENT_ACCOUNT_FORBIDDEN: insufficient role' using errcode = '42501';
  end if;

  return query
    select c.key_id,
           case when c.key_id like 'rzp_test_%' then 'test' else 'live' end,
           c.created_at,
           c.updated_at
    from public.restaurant_razorpay_connections c
    where c.restaurant_id = p_restaurant_id;
end;
$$;

comment on function public.get_razorpay_connection(uuid) is
  'The public face of a restaurant''s Razorpay connection for the settings panel: Key Id, test/live, timestamps. Never a secret. owner/manager only.';

revoke execute on function public.get_razorpay_connection(uuid) from public, anon;
grant execute on function public.get_razorpay_connection(uuid) to authenticated, service_role;

-- ── The provider switch ──────────────────────────────────────────────
--
-- A Razorpay connection is a deliberate per-restaurant act, and the
-- restaurants that make it are the Indian ones — they do not run
-- Square. So the connection wins over the Square switch, and both win
-- over the Stripe default.

create or replace function public.restaurant_card_provider(p_restaurant_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when exists (
      select 1
      from public.restaurant_razorpay_connections c
      where c.restaurant_id = p_restaurant_id
    ) then 'razorpay'
    when exists (
      select 1
      from public.restaurant_pos_integrations i
      join public.pos_credentials c on c.restaurant_id = i.restaurant_id
      where i.restaurant_id = p_restaurant_id
        and i.provider = 'square'
        and i.is_enabled
        and i.payments_enabled
    ) then 'square'
    else 'stripe'
  end
$$;

comment on function public.restaurant_card_provider(uuid) is
  'stripe, square or razorpay: who takes this restaurant''s card payments. Razorpay with a connection stored; Square only with a live connection and payments switched on; otherwise Stripe.';

-- ── The diner can see a card button ──────────────────────────────────
--
-- The 20261125090000 version with Razorpay's readiness added: a stored
-- connection IS the readiness (its keys were validated when they were
-- linked), as a switched-on Square connection is.

create or replace function public.get_public_payment_settings(
  target_restaurant_id uuid
)
returns table (
  can_take_card boolean,
  tipping_enabled boolean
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
    coalesce(s.tipping_enabled, false) as tipping_enabled
  from public.restaurant_settings s
  join public.restaurants r on r.id = s.restaurant_id
  left join public.restaurant_payment_accounts a
    on a.restaurant_id = s.restaurant_id
  where s.restaurant_id = target_restaurant_id
$$;

-- ── Starting a payment ───────────────────────────────────────────────
--
-- Both functions are the 20261214090000 versions with one change: the
-- Stripe account check now runs only for Stripe. A Razorpay restaurant
-- has no Stripe account to be ready; its connection is the readiness,
-- and restaurant_card_provider() has already said so.

create or replace function public.start_order_payment(
  p_order_id uuid,
  p_tip_amount numeric default 0
)
returns table (
  payment_id uuid,
  amount numeric,
  tip_amount numeric,
  total_amount numeric,
  currency text,
  stripe_account_id text,
  provider text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders%rowtype;
  v_settings public.restaurant_settings%rowtype;
  v_account public.restaurant_payment_accounts%rowtype;
  v_payment_id uuid;
  v_existing public.order_payments%rowtype;
  v_provider text;
begin
  if p_tip_amount is null or p_tip_amount < 0 then
    raise exception 'Tip cannot be negative' using errcode = '22023';
  end if;

  select * into v_order from public.orders o where o.id = p_order_id;
  if not found then
    raise exception 'PAYMENT_ORDER_NOT_FOUND: no such order' using errcode = 'P0002';
  end if;

  if not public.order_belongs_to_caller(p_order_id) then
    raise exception 'PAYMENT_NOT_YOUR_ORDER: order belongs to another session' using errcode = '42501';
  end if;

  if v_order.status = 'cancelled' then
    raise exception 'PAYMENT_ORDER_CANCELLED: order was cancelled' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.payment_orders po
    join public.order_payments p on p.id = po.payment_id
    where po.order_id = p_order_id and p.status = 'succeeded'
  ) then
    raise exception 'PAYMENT_ALREADY_PAID: order already has a succeeded payment' using errcode = '23505';
  end if;

  select * into v_settings
  from public.restaurant_settings s
  where s.restaurant_id = v_order.restaurant_id;

  if not found or not v_settings.accept_card then
    raise exception 'PAYMENT_CARD_NOT_ACCEPTED: restaurant does not accept card' using errcode = '22023';
  end if;

  if not v_settings.tipping_enabled and p_tip_amount > 0 then
    raise exception 'PAYMENT_TIPPING_DISABLED: restaurant has tipping switched off' using errcode = '22023';
  end if;

  -- Who takes this restaurant's card payments, named once and returned
  -- to the caller: the account check below and the checkout branch in
  -- the app both read this, never an inferred NULL.
  v_provider := public.restaurant_card_provider(v_order.restaurant_id);

  -- Only a Stripe restaurant needs a Stripe account: Square and
  -- Razorpay settle through their own connection.
  if v_provider = 'stripe' then
    select * into v_account
    from public.restaurant_payment_accounts a
    where a.restaurant_id = v_order.restaurant_id;

    if not found or not v_account.charges_enabled then
      raise exception 'PAYMENT_ACCOUNT_NOT_READY: connected account cannot take charges' using errcode = '22023';
    end if;
  end if;

  select p.* into v_existing
  from public.order_payments p
  join public.payment_orders po on po.payment_id = p.id
  where po.order_id = p_order_id
    and p.status = 'pending'
  order by p.created_at
  limit 1;

  if found then
    if v_existing.tip_amount <> p_tip_amount then
      raise exception 'PAYMENT_IN_PROGRESS: a payment for this order is already open with a different tip'
        using errcode = '22023';
    end if;

    return query
      select p.id, p.amount, p.tip_amount, p.total_amount, p.currency,
             v_account.stripe_account_id, v_provider
      from public.order_payments p
      where p.id = v_existing.id;
    return;
  end if;

  insert into public.order_payments (
    restaurant_id, status, method, amount, tip_amount, currency
  ) values (
    v_order.restaurant_id, 'pending', 'card',
    v_order.total, p_tip_amount, v_order.currency
  )
  returning id into v_payment_id;

  insert into public.payment_orders (payment_id, order_id, restaurant_id, amount)
  values (v_payment_id, p_order_id, v_order.restaurant_id, v_order.total);

  return query
    select p.id, p.amount, p.tip_amount, p.total_amount, p.currency,
           v_account.stripe_account_id, v_provider
    from public.order_payments p
    where p.id = v_payment_id;
end;
$$;

create or replace function public.start_tab_payment(
  p_tip_amount numeric default 0
)
returns table (
  payment_id uuid,
  amount numeric,
  tip_amount numeric,
  total_amount numeric,
  currency text,
  stripe_account_id text,
  order_count integer,
  provider text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.customer_sessions%rowtype;
  v_settings public.restaurant_settings%rowtype;
  v_account public.restaurant_payment_accounts%rowtype;
  v_order_ids uuid[];
  v_total numeric(10, 2);
  v_currency text;
  v_currency_count integer;
  v_count integer;
  v_payment_id uuid;
  v_existing public.order_payments%rowtype;
  v_provider text;
begin
  if p_tip_amount is null or p_tip_amount < 0 then
    raise exception 'Tip cannot be negative' using errcode = '22023';
  end if;

  select * into v_session
  from public.customer_sessions cs
  where cs.user_id = auth.uid();

  if not found then
    raise exception 'PAYMENT_NO_SESSION: no active session for this diner' using errcode = 'P0002';
  end if;

  select * into v_settings
  from public.restaurant_settings s
  where s.restaurant_id = v_session.restaurant_id;

  if not found or not v_settings.accept_card then
    raise exception 'PAYMENT_CARD_NOT_ACCEPTED: restaurant does not accept card' using errcode = '22023';
  end if;

  if not v_settings.tipping_enabled and p_tip_amount > 0 then
    raise exception 'PAYMENT_TIPPING_DISABLED: restaurant has tipping switched off' using errcode = '22023';
  end if;

  -- Who takes this restaurant's card payments, named once and returned
  -- to the caller, as in start_order_payment.
  v_provider := public.restaurant_card_provider(v_session.restaurant_id);

  -- Only a Stripe restaurant needs a Stripe account, as in
  -- start_order_payment.
  if v_provider = 'stripe' then
    select * into v_account
    from public.restaurant_payment_accounts a
    where a.restaurant_id = v_session.restaurant_id;

    if not found or not v_account.charges_enabled then
      raise exception 'PAYMENT_ACCOUNT_NOT_READY: connected account cannot take charges' using errcode = '22023';
    end if;
  end if;

  select p.* into v_existing
  from public.order_payments p
  where p.restaurant_id = v_session.restaurant_id
    and p.status = 'pending'
    and p.split_id is null
    and exists (
      select 1
      from public.payment_orders po
      join public.orders o on o.id = po.order_id
      where po.payment_id = p.id and o.customer_session_id = v_session.id
    )
  order by p.created_at
  limit 1;

  if found then
    if v_existing.tip_amount <> p_tip_amount then
      raise exception 'PAYMENT_IN_PROGRESS: a payment for this tab is already open with a different tip'
        using errcode = '22023';
    end if;

    return query
      select p.id, p.amount, p.tip_amount, p.total_amount, p.currency,
             v_account.stripe_account_id,
             (select count(*)::integer from public.payment_orders po where po.payment_id = p.id),
             v_provider
      from public.order_payments p
      where p.id = v_existing.id;
    return;
  end if;

  select
    array_agg(o.id),
    count(*)::integer,
    coalesce(sum(o.total), 0),
    min(o.currency),
    count(distinct o.currency)::integer
  into v_order_ids, v_count, v_total, v_currency, v_currency_count
  from public.orders o
  where o.customer_session_id = v_session.id
    and o.status <> 'cancelled'
    and not exists (
      select 1
      from public.payment_orders po
      join public.order_payments p on p.id = po.payment_id
      where po.order_id = o.id and p.status = 'succeeded'
    )
    and not exists (
      select 1
      from public.tab_split_orders so
      join public.tab_splits s on s.id = so.split_id
      where so.order_id = o.id and so.active and s.status = 'open'
    );

  if v_count = 0 then
    raise exception 'PAYMENT_NOTHING_TO_PAY: this tab has no unpaid orders' using errcode = '22023';
  end if;

  if v_currency_count > 1 then
    raise exception 'PAYMENT_MIXED_CURRENCY: this tab mixes currencies and must be paid per order'
      using errcode = '22023';
  end if;

  insert into public.order_payments (
    restaurant_id, status, method, amount, tip_amount, currency
  ) values (
    v_session.restaurant_id, 'pending', 'card', v_total, p_tip_amount, v_currency
  )
  returning id into v_payment_id;

  insert into public.payment_orders (payment_id, order_id, restaurant_id, amount)
  select v_payment_id, o.id, v_session.restaurant_id, o.total
  from public.orders o
  where o.id = any(v_order_ids);

  return query
    select p.id, p.amount, p.tip_amount, p.total_amount, p.currency,
           v_account.stripe_account_id, v_count, v_provider
    from public.order_payments p
    where p.id = v_payment_id;
end;
$$;

-- ── Razorpay's side of a payment ─────────────────────────────────────

alter table public.order_payments
  add column razorpay_payment_link_id text,
  add column razorpay_payment_id text,
  add column razorpay_checkout_url text;

create unique index order_payments_razorpay_link_key
  on public.order_payments (razorpay_payment_link_id)
  where razorpay_payment_link_id is not null;
create unique index order_payments_razorpay_payment_key
  on public.order_payments (razorpay_payment_id)
  where razorpay_payment_id is not null;

comment on column public.order_payments.razorpay_payment_link_id is
  'The Razorpay Payment Link created for this payment. Settlement keys on it, as Stripe settlement keys on the checkout session.';
comment on column public.order_payments.razorpay_checkout_url is
  'The hosted Payment Link URL the diner was sent to.';

-- A UPI payment is not a card payment, and Reports should say so.
alter table public.order_payments
  drop constraint order_payments_method_valid,
  add constraint order_payments_method_valid check (
    method in ('card', 'cash', 'card_terminal', 'comp', 'upi')
  );

-- A double-paid Razorpay payment is recorded like the other two.
alter table public.payment_conflicts
  drop constraint payment_conflicts_provider_valid,
  add constraint payment_conflicts_provider_valid check (
    provider in ('stripe', 'square', 'razorpay')
  );

-- Refunds carry the provider's refund id, as Square's do.
alter table public.payment_refunds
  add column razorpay_refund_id text;

create unique index payment_refunds_razorpay_refund_key
  on public.payment_refunds (razorpay_refund_id)
  where razorpay_refund_id is not null;

-- ── Recording the checkout, and settling it ──────────────────────────

-- The diner's request records which Payment Link its checkout created.
-- Same ownership and state rules as attach_square_checkout().
create function public.attach_razorpay_payment_link(
  p_payment_id uuid,
  p_payment_link_id text,
  p_checkout_url text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_covered integer;
  v_mine integer;
  v_existing text;
  v_status text;
begin
  select count(*), count(*) filter (where public.order_belongs_to_caller(po.order_id))
  into v_covered, v_mine
  from public.payment_orders po
  where po.payment_id = p_payment_id;

  if v_covered = 0 or v_mine <> v_covered then
    raise exception 'PAYMENT_NOT_YOUR_ORDER: order belongs to another session' using errcode = '42501';
  end if;

  select razorpay_payment_link_id, status into v_existing, v_status
  from public.order_payments
  where id = p_payment_id;

  if v_existing is not null and v_existing = p_payment_link_id then
    return;
  end if;

  if v_status <> 'pending' or v_existing is not null then
    raise exception 'PAYMENT_NOT_PENDING: payment is not pending or already has a different checkout'
      using errcode = '22023';
  end if;

  update public.order_payments
  set razorpay_payment_link_id = p_payment_link_id,
      razorpay_checkout_url = p_checkout_url
  where id = p_payment_id;
end;
$$;

revoke execute on function public.attach_razorpay_payment_link(uuid, text, text) from public, anon;
grant execute on function public.attach_razorpay_payment_link(uuid, text, text) to authenticated, service_role;

-- Razorpay's signed webhook settles, exactly as the other providers':
-- the only path to 'succeeded' for a Razorpay payment, idempotent
-- under redelivery (UPI completes late and Razorpay sends overlapping
-- events), refusing an amount or currency that doesn't match, and
-- answering 'double_paid' when the bill was settled another way first
-- — that payment is recorded in payment_conflicts for a refund.
-- Razorpay amounts are always the currency's minor unit (paise for
-- INR); there is no zero-decimal case on this rail.
-- p_method is Razorpay's own word for how the diner paid ('upi',
-- 'card', 'netbanking', …): a UPI payment is recorded as 'upi',
-- everything else as 'card'.
create function public.settle_razorpay_payment(
  p_payment_link_id text,
  p_razorpay_payment_id text,
  p_total_minor_units bigint,
  p_currency text,
  p_method text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment public.order_payments%rowtype;
begin
  select * into v_payment
  from public.order_payments
  where razorpay_payment_link_id = p_payment_link_id;

  if not found then
    return 'unknown';
  end if;

  if v_payment.status = 'succeeded' then
    return 'already';
  end if;

  -- A webhook replay after the conflict was recorded (the payment is
  -- cancelled by then, which would otherwise read as a mismatch).
  if exists (
    select 1 from public.payment_conflicts
    where provider = 'razorpay' and provider_payment_id = p_razorpay_payment_id
  ) then
    return 'double_paid';
  end if;

  if v_payment.status <> 'pending' or upper(p_currency) <> v_payment.currency then
    return 'mismatch';
  end if;

  if p_total_minor_units <> round(v_payment.total_amount * 100)::bigint then
    return 'mismatch';
  end if;

  begin
    update public.order_payments
    set status = 'succeeded',
        paid_at = now(),
        razorpay_payment_id = p_razorpay_payment_id,
        method = case when p_method = 'upi' then 'upi' else 'card' end
    where id = v_payment.id;
  exception when unique_violation then
    if sqlerrm not like 'PAYMENT_ORDER_ALREADY_SETTLED%' then
      raise;
    end if;
    update public.order_payments
    set razorpay_payment_id = p_razorpay_payment_id
    where id = v_payment.id;
    perform public.record_payment_conflict(v_payment.id, 'razorpay', p_razorpay_payment_id);
    return 'double_paid';
  end;

  return 'settled';
end;
$$;

comment on function public.settle_razorpay_payment(text, text, bigint, text, text) is
  'Settles a Razorpay payment from a verified Razorpay webhook: settled, already, unknown, mismatch, or double_paid (recorded in payment_conflicts for a refund). service_role only.';

revoke execute on function public.settle_razorpay_payment(text, text, bigint, text, text) from public, anon, authenticated;
grant execute on function public.settle_razorpay_payment(text, text, bigint, text, text) to service_role;

-- Marks an expired or cancelled Payment Link. Webhook-only, and never
-- touches an already-succeeded payment — mark_order_payment_failed()'s
-- rule, keyed on the payment link instead of a checkout session.
create function public.mark_razorpay_payment_failed(
  p_payment_link_id text,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_status not in ('failed', 'cancelled') then
    raise exception 'Invalid terminal payment status: %', p_status
      using errcode = '22023';
  end if;

  update public.order_payments
  set status = p_status
  where razorpay_payment_link_id = p_payment_link_id
    and status = 'pending';

  return found;
end;
$$;

comment on function public.mark_razorpay_payment_failed(text, text) is
  'Marks a pending Razorpay payment failed or cancelled from a verified Razorpay webhook event. Never touches an already-succeeded payment.';

revoke execute on function public.mark_razorpay_payment_failed(text, text) from public, anon, authenticated;
grant execute on function public.mark_razorpay_payment_failed(text, text) to service_role;
