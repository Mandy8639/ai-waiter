-- Record refunds a restaurant made in Razorpay itself.
--
-- A Razorpay webhook is registered on the restaurant's whole account,
-- so refund.processed also fires for refunds the owner started in
-- Razorpay's own dashboard, which Tableside never saw begin.
-- mark_refund_settled() ignores those (it only settles refunds
-- Tableside started, by their provider id), so without this function
-- an outside refund would never reach payment_refunds and Reports
-- would overstate the restaurant's takings.
--
-- This records the finished refund directly: the row is born
-- 'succeeded', because refund.processed means the money already
-- moved. Refunds for payments Tableside doesn't know (the restaurant
-- takes Razorpay payments outside Tableside too) answer 'unknown'
-- and record nothing — that is normal traffic on the restaurant's
-- own account, not an error.

create function public.record_external_razorpay_refund(
  p_razorpay_payment_id text,
  p_razorpay_refund_id text,
  p_amount_minor_units bigint
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment public.order_payments%rowtype;
begin
  if exists (
    select 1 from public.payment_refunds
    where razorpay_refund_id = p_razorpay_refund_id
  ) then
    return 'already';
  end if;

  select * into v_payment
  from public.order_payments
  where razorpay_payment_id = p_razorpay_payment_id
    and status = 'succeeded';

  if not found then
    return 'unknown';
  end if;

  begin
    insert into public.payment_refunds (
      payment_id, restaurant_id, amount, currency, reason, status,
      razorpay_refund_id, refunded_at
    ) values (
      v_payment.id,
      v_payment.restaurant_id,
      -- Razorpay amounts are minor units at scale 100 for every
      -- currency it settles (see settle_razorpay_payment).
      round(p_amount_minor_units / 100.0, 2),
      v_payment.currency,
      'Refunded in Razorpay, outside Tableside',
      'succeeded',
      p_razorpay_refund_id,
      now()
    );
  exception
    when unique_violation then
      -- A redelivery raced the check above; the row exists either way.
      return 'already';
    when sqlstate '22023' then
      -- The refunds trigger (20260902110000) refuses a refund larger
      -- than what is left of the payment. The money already moved at
      -- Razorpay, so this is not a retryable failure — it is a fact
      -- that doesn't fit, and a person needs to reconcile it. Answer
      -- distinctly so the webhook reports it instead of erroring.
      if sqlerrm like 'REFUND_EXCEEDS_PAYMENT%' then
        return 'exceeds';
      end if;
      raise;
  end;

  return 'recorded';
end;
$$;

comment on function public.record_external_razorpay_refund(text, text, bigint) is
  'Records a refund the restaurant made in Razorpay itself (webhook refund.processed) so Reports stay true. Idempotent by Razorpay refund id; answers unknown for payments Tableside never settled. Service-role only: a webhook has no signed-in user.';

revoke execute on function public.record_external_razorpay_refund(text, text, bigint) from public;
revoke execute on function public.record_external_razorpay_refund(text, text, bigint) from anon, authenticated;
grant execute on function public.record_external_razorpay_refund(text, text, bigint) to service_role;
