-- Razorpay refunds: start, attach, settle.
--
-- Three pieces, each mirroring its Stripe/Square counterpart:
-- 1. start_refund() learns the razorpay provider. It decides from the
--    payment's own ids; a Razorpay payment carries razorpay_payment_id
--    and neither of the others, and until now it fell through to
--    REFUND_NO_PAYMENT_INTENT — a settled Razorpay payment simply
--    could not be refunded from Tableside. The returns table gains
--    razorpay_payment_id, so the function is dropped and recreated;
--    the body is the 20261114090000 version with only the provider
--    case, the new return column and its grants reapplied.
-- 2. attach_refund_razorpay_id() links the Razorpay refund back to
--    its row (attach_refund_square_id's shape: owner/manager only,
--    refuses to repoint, maps the provider's status words).
-- 3. mark_razorpay_refund_settled() finishes a refund from the
--    webhook (mark_refund_settled's shape, keyed on the Razorpay id,
--    service-role only).

drop function public.start_refund(uuid, numeric, text);

create function public.start_refund(
  p_payment_id uuid,
  p_amount numeric,
  p_reason text
)
returns table (
  refund_id uuid,
  amount numeric,
  currency text,
  -- 'stripe', 'square' or 'razorpay': the server sends the refund
  -- there next. 'none': cash or a card machine, recorded as done;
  -- nothing to send.
  provider text,
  stripe_payment_intent_id text,
  stripe_account_id text,
  square_payment_id text,
  restaurant_id uuid,
  payment_total numeric,
  razorpay_payment_id text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment public.order_payments%rowtype;
  v_account public.restaurant_payment_accounts%rowtype;
  v_role text;
  v_provider text;
  v_refund_id uuid;
  v_amount numeric(10, 2);
begin
  select * into v_payment from public.order_payments where id = p_payment_id;
  if not found then
    raise exception 'REFUND_PAYMENT_NOT_FOUND: no such payment' using errcode = 'P0002';
  end if;

  v_role := public.current_restaurant_role(v_payment.restaurant_id);
  if v_role is null or v_role not in ('owner', 'manager') then
    raise exception 'REFUND_FORBIDDEN: only an owner or manager can refund a payment'
      using errcode = '42501';
  end if;

  if v_payment.method = 'comp' then
    raise exception 'REFUND_NOTHING_CHARGED: nothing was charged for this order'
      using errcode = '22023';
  end if;

  if v_payment.status <> 'succeeded' then
    raise exception 'REFUND_PAYMENT_NOT_SETTLED: only a settled payment can be refunded'
      using errcode = '22023';
  end if;

  v_provider := case
    when v_payment.method in ('cash', 'card_terminal') then 'none'
    when v_payment.stripe_payment_intent_id is not null then 'stripe'
    when v_payment.square_payment_id is not null then 'square'
    when v_payment.razorpay_payment_id is not null then 'razorpay'
  end;
  if v_provider is null then
    raise exception 'REFUND_NO_PAYMENT_INTENT: this payment has no card charge to refund'
      using errcode = '22023';
  end if;

  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'REFUND_REASON_REQUIRED: give a reason for the refund' using errcode = '22023';
  end if;

  v_amount := coalesce(
    p_amount,
    v_payment.total_amount - public.payment_refunded_total(p_payment_id)
  );

  if v_amount <= 0 then
    raise exception 'REFUND_NOTHING_LEFT: this payment is already fully refunded'
      using errcode = '22023';
  end if;

  if public.payment_refunded_total(p_payment_id) + v_amount > v_payment.total_amount then
    raise exception 'REFUND_EXCEEDS_PAYMENT: refunding % would exceed the % charged',
      v_amount, v_payment.total_amount
      using errcode = '22023';
  end if;

  if v_provider = 'stripe' then
    select * into v_account
    from public.restaurant_payment_accounts a
    where a.restaurant_id = v_payment.restaurant_id;
    if not found then
      raise exception 'REFUND_NO_ACCOUNT: restaurant has no connected account' using errcode = '22023';
    end if;
  end if;

  insert into public.payment_refunds (
    payment_id, restaurant_id, amount, currency, reason, status, refunded_at, created_by
  ) values (
    p_payment_id, v_payment.restaurant_id, v_amount, v_payment.currency, trim(p_reason),
    case when v_provider = 'none' then 'succeeded' else 'pending' end,
    case when v_provider = 'none' then now() end,
    auth.uid()
  )
  returning id into v_refund_id;

  return query
    select r.id, r.amount, r.currency, v_provider,
           v_payment.stripe_payment_intent_id, v_account.stripe_account_id,
           v_payment.square_payment_id, v_payment.restaurant_id, v_payment.total_amount,
           v_payment.razorpay_payment_id
    from public.payment_refunds r
    where r.id = v_refund_id;
end;
$$;

revoke execute on function public.start_refund(uuid, numeric, text) from public, anon;
grant execute on function public.start_refund(uuid, numeric, text) to authenticated, service_role;

create function public.attach_refund_razorpay_id(
  p_refund_id uuid,
  p_razorpay_refund_id text,
  p_status text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_refund public.payment_refunds%rowtype;
  v_role text;
begin
  select * into v_refund from public.payment_refunds where id = p_refund_id for update;
  if not found then
    raise exception 'REFUND_NOT_FOUND: no such refund' using errcode = 'P0002';
  end if;

  v_role := public.current_restaurant_role(v_refund.restaurant_id);
  if v_role is null or v_role not in ('owner', 'manager') then
    raise exception 'REFUND_FORBIDDEN: only an owner or manager can refund a payment'
      using errcode = '42501';
  end if;

  if p_razorpay_refund_id is null or length(p_razorpay_refund_id) not between 1 and 192 then
    raise exception 'REFUND_INVALID: missing Razorpay refund id' using errcode = '22023';
  end if;
  if v_refund.razorpay_refund_id is not null and v_refund.razorpay_refund_id <> p_razorpay_refund_id then
    raise exception 'REFUND_ALREADY_LINKED: this refund already points at a different Razorpay refund'
      using errcode = '22023';
  end if;

  if v_refund.status <> 'pending' then
    return v_refund.status;
  end if;

  update public.payment_refunds
  set razorpay_refund_id = p_razorpay_refund_id,
      status = case lower(p_status)
        when 'processed' then 'succeeded'
        when 'failed' then 'failed'
        else 'pending'
      end,
      refunded_at = case when lower(p_status) = 'processed' then now() end,
      updated_at = now()
  where id = p_refund_id;

  return (select status from public.payment_refunds where id = p_refund_id);
end;
$$;

comment on function public.attach_refund_razorpay_id(uuid, text, text) is
  'Links a Razorpay refund to its row and records the status Razorpay reported at creation (usually pending; the webhook settles it). Idempotent for the same refund id; refuses to repoint at a different one.';

revoke execute on function public.attach_refund_razorpay_id(uuid, text, text) from public, anon;
grant execute on function public.attach_refund_razorpay_id(uuid, text, text) to authenticated, service_role;

create function public.mark_razorpay_refund_settled(
  p_razorpay_refund_id text,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_current text;
begin
  if p_status not in ('succeeded', 'failed', 'cancelled') then
    raise exception 'Invalid terminal refund status: %', p_status using errcode = '22023';
  end if;

  select status into v_current
  from public.payment_refunds
  where razorpay_refund_id = p_razorpay_refund_id;

  if not found then
    return false;
  end if;

  -- Replay, or a late event for something already settled.
  if v_current = p_status then
    return true;
  end if;
  if v_current = 'succeeded' then
    return true;
  end if;

  update public.payment_refunds
  set status = p_status,
      refunded_at = case when p_status = 'succeeded' then now() else refunded_at end
  where razorpay_refund_id = p_razorpay_refund_id;

  return true;
end;
$$;

comment on function public.mark_razorpay_refund_settled(text, text) is
  'Settles a refund from a verified Razorpay webhook event. Idempotent, never downgrades a succeeded refund, and returns false rather than raising for an unknown refund so Razorpay does not retry a 500 forever.';

revoke execute on function public.mark_razorpay_refund_settled(text, text) from public;
revoke execute on function public.mark_razorpay_refund_settled(text, text) from anon, authenticated;
grant execute on function public.mark_razorpay_refund_settled(text, text) to service_role;
