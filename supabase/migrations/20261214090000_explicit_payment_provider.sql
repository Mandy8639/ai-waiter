-- The payment-start functions name their provider.
--
-- Since Square landed (20261110090000), start_order_payment and
-- start_tab_payment have signalled "this restaurant takes cards through
-- Square" by returning a NULL stripe_account_id, and the two checkout
-- actions branch on that absence (src/lib/payments/checkout.ts,
-- tab-checkout.ts). That encoding has no room for a third provider: a
-- Razorpay restaurant (India, planned) would also come back with no
-- Stripe account and be sent to Square's checkout.
--
-- Both functions now return the provider itself, from the same
-- restaurant_card_provider() they already consult for the account
-- check. Nothing else changes: same payment rows, same checks, same
-- errors. stripe_account_id stays in the result — the Stripe path
-- needs it to open the session on the restaurant's own account.
--
-- CREATE OR REPLACE cannot change a function's return type, so both
-- are dropped and recreated; their grants are reapplied at the end
-- exactly as they stand (20260902090000, 20261002090000,
-- 20261017090000). The bodies are the 20261110090000 versions with the
-- provider threaded through, nothing more.

drop function public.start_order_payment(uuid, numeric);
drop function public.start_tab_payment(numeric);

create function public.start_order_payment(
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

  -- Square restaurants don't need a Stripe account.
  if v_provider <> 'square' then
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

create function public.start_tab_payment(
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

  -- Square restaurants don't need a Stripe account.
  if v_provider <> 'square' then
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

-- Grants, exactly as they stood before the drop (20260902090000,
-- 20261002090000, 20261017090000).
revoke execute on function public.start_order_payment(uuid, numeric) from public, anon;
grant execute on function public.start_order_payment(uuid, numeric) to authenticated, service_role;
revoke execute on function public.start_tab_payment(numeric) from public, anon;
grant execute on function public.start_tab_payment(numeric) to authenticated;
