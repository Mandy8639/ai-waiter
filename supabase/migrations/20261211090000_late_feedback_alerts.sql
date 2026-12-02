-- Late feedback reaches the owner too (Growth Suite A3 follow-up).
--
-- The review sweep (20261205090000) raises an unhappy-guest alert when a
-- 1–2 star rating is already there when it decides a visit, about two
-- hours after the food is served. But a diner can rate up to two days
-- after their order (20261006090000), and a low rating left at, say,
-- hour three reached the Feedback page only — the owner was never told,
-- and never offered the drafted apology.
--
-- claim_review_requests() is redefined (same signature, same grants)
-- with one more step at the end: such late ratings raise the same alert,
-- once per visit, for the same guests (an email and consent on file).
-- Their review ask was already handled, so nothing is held; the alert's
-- review_send_id points at that already-decided ask, and the apology
-- (claim_recovery_apology()) finds it not held and sends no review link
-- with it — the ask is never sent twice.

create or replace function public.claim_review_requests(
  p_email_configured boolean,
  p_limit integer default 50
)
returns table (
  action text,
  send_id uuid,
  alert_id uuid,
  restaurant_id uuid,
  restaurant_name text,
  guest_name text,
  guest_email text,
  order_id uuid,
  order_number integer,
  rating smallint,
  feedback_comment text,
  review_url text,
  reason text,
  email_consent boolean
)
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_candidate record;
  v_guest public.guests%rowtype;
  v_status text;
  v_reason text;
  v_send_id uuid;
  v_alert_id uuid;
  v_rated_order_id uuid;
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 200));
begin
  for v_candidate in
    select * from public.review_request_candidates() limit v_limit
  loop
    select g.* into v_guest from public.guests g where g.id = v_candidate.guest_id;

    if v_guest.email is null then
      v_status := 'skipped'; v_reason := 'no_email';
    elsif v_guest.email_consent_at is null then
      v_status := 'skipped'; v_reason := 'no_email_consent';
    elsif v_candidate.min_rating is not null and v_candidate.min_rating <= 2 then
      v_status := 'held'; v_reason := 'held_pending_owner';
    elsif not coalesce(p_email_configured, false) then
      v_status := 'skipped'; v_reason := 'email_not_configured';
    else
      v_status := 'pending';
      v_reason := case
        when v_candidate.min_rating is null then 'no_feedback'
        when v_candidate.min_rating >= 4 then 'rating_4_5'
        else 'rating_3'
      end;
    end if;

    v_send_id := null;
    insert into public.automation_sends (
      restaurant_id, automation, guest_id, order_id, session_id,
      channel, status, reason, hold_until
    ) values (
      v_candidate.restaurant_id, 'review_request', v_candidate.guest_id,
      v_candidate.order_id, v_candidate.session_id,
      case when v_status in ('pending', 'held') then 'email' end,
      v_status, v_reason,
      case when v_status = 'held' then now() + interval '48 hours' end
    )
    on conflict (automation, guest_id, session_id) do nothing
    returning id into v_send_id;

    if v_send_id is null then
      continue;
    end if;

    v_alert_id := null;
    v_rated_order_id := null;
    if v_status = 'held' then
      -- The alert points at the order the low rating was given on, so
      -- the owner reads the right comment.
      select f.order_id into v_rated_order_id
      from public.order_feedback f
      join public.orders o2 on o2.id = f.order_id
      where o2.customer_session_id = v_candidate.session_id
        and o2.restaurant_id = v_candidate.restaurant_id
      order by f.rating asc, f.created_at desc
      limit 1;

      insert into public.guest_recovery_alerts (
        restaurant_id, guest_id, order_id, session_id, review_send_id, rating
      ) values (
        v_candidate.restaurant_id, v_candidate.guest_id,
        coalesce(v_rated_order_id, v_candidate.order_id),
        v_candidate.session_id, v_send_id, v_candidate.min_rating
      )
      returning id into v_alert_id;
    end if;

    return query
    select
      case v_status
        when 'pending' then 'send_review'
        when 'held' then 'owner_alert'
        else 'skipped'
      end,
      v_send_id,
      v_alert_id,
      r.id,
      r.name,
      v_guest.name,
      case when v_status = 'pending' then v_guest.email end,
      o.id,
      o.order_number::integer,
      v_candidate.min_rating,
      (select f.comment
         from public.order_feedback f
         join public.orders o2 on o2.id = f.order_id
        where o2.customer_session_id = v_candidate.session_id
          and o2.restaurant_id = v_candidate.restaurant_id
        order by f.rating asc, f.created_at desc
        limit 1),
      case when v_status = 'pending' then r.google_review_url end,
      v_reason,
      v_guest.email_consent_at is not null
    from public.restaurants r
    join public.orders o on o.id = coalesce(v_rated_order_id, v_candidate.order_id)
    where r.id = v_candidate.restaurant_id;
  end loop;

  -- Held asks the owner has acted on, or that have waited 48 hours.
  if coalesce(p_email_configured, false) then
    return query
    with released as (
      update public.automation_sends s
      set status = 'pending',
          reason = case when s.released_at is not null
                        then 'released_by_owner' else 'hold_expired' end
      from public.restaurants r, public.restaurant_settings rs
      where s.automation = 'review_request'
        and s.status = 'held'
        and (s.released_at is not null or s.hold_until <= now())
        and r.id = s.restaurant_id
        and r.google_review_url is not null
        and rs.restaurant_id = s.restaurant_id
        and rs.review_requests_enabled
      returning s.id, s.restaurant_id, s.guest_id, s.order_id, s.reason
    )
    select
      'send_review'::text,
      rel.id,
      null::uuid,
      rel.restaurant_id,
      r.name,
      g.name,
      g.email,
      rel.order_id,
      o.order_number::integer,
      null::smallint,
      null::text,
      r.google_review_url,
      rel.reason,
      true
    from released rel
    join public.restaurants r on r.id = rel.restaurant_id
    join public.guests g on g.id = rel.guest_id
    join public.orders o on o.id = rel.order_id
    -- A guest who withdrew consent or their address in the meantime is
    -- not emailed; the row is logged as skipped just below.
    where g.email is not null and g.email_consent_at is not null;

    update public.automation_sends s
    set status = 'skipped', reason = 'no_email_consent', channel = null
    from public.guests g
    where s.automation = 'review_request'
      and s.status = 'pending'
      and s.sent_at is null
      and s.reason in ('released_by_owner', 'hold_expired')
      and g.id = s.guest_id
      and (g.email is null or g.email_consent_at is null);
  end if;

  -- LATE FEEDBACK (20261211090000). A guest who rates 1–2 stars AFTER
  -- their visit's review ask was decided (sent, sending or failed) would
  -- otherwise never reach the owner: the alert above only fires when the
  -- low rating is already there at the sweep. Same rules as above — a
  -- guest who left an email and agreed to hear from the restaurant, at a
  -- restaurant with the automation on — one alert per visit (the unique
  -- indexes), within a week of the rating. Their ask has already been
  -- handled, so nothing is held: the owner may reply, or dismiss.
  return query
  with late as (
    select distinct on (s.guest_id, s.session_id)
      s.id as l_send_id, s.restaurant_id as l_restaurant_id,
      s.guest_id as l_guest_id, s.session_id as l_session_id,
      f.order_id as l_order_id, f.rating as l_rating
    from public.automation_sends s
    join public.orders o
      on o.customer_session_id = s.session_id and o.restaurant_id = s.restaurant_id
    join public.order_feedback f on f.order_id = o.id
    join public.guests g on g.id = s.guest_id
    join public.restaurant_settings rs
      on rs.restaurant_id = s.restaurant_id and rs.review_requests_enabled
    where s.automation = 'review_request'
      and s.status in ('sent', 'pending', 'failed')
      and f.rating <= 2
      and f.created_at > now() - interval '7 days'
      and g.email is not null
      and g.email_consent_at is not null
      and not exists (
        select 1 from public.guest_recovery_alerts a
        where a.guest_id = s.guest_id and a.session_id = s.session_id
      )
    order by s.guest_id, s.session_id, f.rating asc, f.created_at desc
  ),
  inserted as (
    insert into public.guest_recovery_alerts (
      restaurant_id, guest_id, order_id, session_id, review_send_id, rating
    )
    select l_restaurant_id, l_guest_id, l_order_id, l_session_id, l_send_id, l_rating
    from late
    on conflict do nothing
    returning id, restaurant_id, guest_id, order_id, review_send_id, rating
  )
  select
    'owner_alert'::text,
    i.review_send_id,
    i.id,
    i.restaurant_id,
    r.name,
    g.name,
    null::text,
    i.order_id,
    o.order_number::integer,
    i.rating::smallint,
    (select f.comment from public.order_feedback f where f.order_id = i.order_id),
    null::text,
    'late_feedback'::text,
    true
  from inserted i
  join public.restaurants r on r.id = i.restaurant_id
  join public.guests g on g.id = i.guest_id
  join public.orders o on o.id = i.order_id;
end;
$$;

revoke execute on function public.claim_review_requests(boolean, integer) from public, anon, authenticated;
grant execute on function public.claim_review_requests(boolean, integer) to service_role;
