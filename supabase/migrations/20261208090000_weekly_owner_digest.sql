-- The Monday owner digest (Batch 3, owner ops 1a).
--
-- The daily summary (phase F, 20260929090000) tells an owner about
-- yesterday. Nothing told them about last week: whether it was busier
-- than the one before, whether guests came back, what they said. This
-- is that email, once a week, built only from rows the app already
-- holds — nothing estimated, nothing trended beyond "last week vs the
-- week before".
--
-- It rides the phase F machinery whole: sent by the same daily cron run
-- (on the restaurant's own Monday — Vercel's Hobby plan allows no more
-- cron jobs than it already has to spare), claimed once per owner per
-- week in email_dispatches, to owners who haven't turned it off (a new
-- per-owner preference, default on, like the other three).
--
-- "Week" is Monday to Sunday in the restaurant's own timezone.

alter table public.restaurant_users
  add column email_weekly_digest boolean not null default true;

comment on column public.restaurant_users.email_weekly_digest is
  'Whether this member (owners only, in practice) gets the Monday digest email (20261208090000). Changed only through set_my_weekly_digest_email().';

create function public.set_my_weekly_digest_email(
  target_restaurant_id uuid,
  p_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.restaurant_users
  set email_weekly_digest = coalesce(p_enabled, true)
  where restaurant_id = target_restaurant_id
    and user_id = auth.uid();

  if not found then
    raise exception 'EMAIL_PREFS_NOT_A_MEMBER' using errcode = '42501';
  end if;
end;
$$;

comment on function public.set_my_weekly_digest_email(uuid, boolean) is
  'Sets the CALLER''s own Monday digest preference for one restaurant. Never another member''s.';

revoke execute on function public.set_my_weekly_digest_email(uuid, boolean) from public, anon;
grant execute on function public.set_my_weekly_digest_email(uuid, boolean) to authenticated;

-- The recipient list learns the new kind. Same signature and grants.
create or replace function public.get_owner_email_recipients(
  target_restaurant_id uuid,
  p_kind text
)
returns table (user_id uuid, email text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_kind not in ('daily_summary', 'payment_alert', 'guest_alert', 'weekly_digest') then
    raise exception 'EMAIL_UNKNOWN_KIND' using errcode = '22023';
  end if;

  return query
  select ru.user_id, u.email::text
  from public.restaurant_users ru
  join auth.users u on u.id = ru.user_id
  where ru.restaurant_id = target_restaurant_id
    and ru.role = 'owner'
    and u.email is not null
    and coalesce(u.is_anonymous, false) = false
    and case p_kind
          when 'daily_summary' then ru.email_daily_summary
          when 'guest_alert' then ru.email_guest_alerts
          when 'weekly_digest' then ru.email_weekly_digest
          else ru.email_payment_alerts
        end;
end;
$$;

revoke execute on function public.get_owner_email_recipients(uuid, text) from public, anon, authenticated;
grant execute on function public.get_owner_email_recipients(uuid, text) to service_role;

alter table public.email_dispatches
  drop constraint email_dispatches_kind_valid;
alter table public.email_dispatches
  add constraint email_dispatches_kind_valid check (
    kind in (
      'daily_summary',
      'subscription_past_due',
      'card_payments_disabled',
      'diner_payment_failed',
      'guest_recovery_alert',
      'weekly_digest'
    )
  );

-- One restaurant's week in numbers. p_week_start is the Monday the week
-- began, in the restaurant's own calendar. Service role only, like
-- get_daily_summary().
create function public.get_weekly_digest(
  target_restaurant_id uuid,
  p_week_start date
)
returns table (
  restaurant_name text,
  currency text,
  order_count integer,
  order_value numeric,
  prev_order_count integer,
  prev_order_value numeric,
  cancelled_count integer,
  top_items jsonb,
  feedback_count integer,
  avg_rating numeric,
  low_rating_count integer,
  guests_new integer,
  guests_returning integer,
  review_asks_sent integer,
  owner_alerts integer,
  ai_incidents integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
  v_prev_from timestamptz;
begin
  select r.timezone into v_tz
  from public.restaurants r
  where r.id = target_restaurant_id;
  if v_tz is null then
    return;
  end if;

  v_from := (p_week_start::timestamp) at time zone v_tz;
  v_to := ((p_week_start + 7)::timestamp) at time zone v_tz;
  v_prev_from := ((p_week_start - 7)::timestamp) at time zone v_tz;

  return query
  select
    r.name,
    r.currency,
    (select count(*)::integer from public.orders o
      where o.restaurant_id = r.id and o.created_at >= v_from and o.created_at < v_to
        and o.status <> 'cancelled'),
    (select coalesce(sum(o.total), 0) from public.orders o
      where o.restaurant_id = r.id and o.created_at >= v_from and o.created_at < v_to
        and o.status <> 'cancelled'),
    (select count(*)::integer from public.orders o
      where o.restaurant_id = r.id and o.created_at >= v_prev_from and o.created_at < v_from
        and o.status <> 'cancelled'),
    (select coalesce(sum(o.total), 0) from public.orders o
      where o.restaurant_id = r.id and o.created_at >= v_prev_from and o.created_at < v_from
        and o.status <> 'cancelled'),
    (select count(*)::integer from public.orders o
      where o.restaurant_id = r.id and o.created_at >= v_from and o.created_at < v_to
        and o.status = 'cancelled'),
    coalesce((
      select jsonb_agg(jsonb_build_object('name', t.name, 'quantity', t.quantity)
                       order by t.quantity desc, t.name)
      from (
        select oi.item_name as name, sum(oi.quantity)::integer as quantity
        from public.order_items oi
        join public.orders o on o.id = oi.order_id
        where o.restaurant_id = r.id and o.created_at >= v_from and o.created_at < v_to
          and o.status <> 'cancelled'
        group by oi.item_name
        order by sum(oi.quantity) desc, oi.item_name
        limit 3
      ) t
    ), '[]'::jsonb),
    (select count(*)::integer from public.order_feedback f
      where f.restaurant_id = r.id and f.created_at >= v_from and f.created_at < v_to),
    (select round(avg(f.rating)::numeric, 1) from public.order_feedback f
      where f.restaurant_id = r.id and f.created_at >= v_from and f.created_at < v_to),
    (select count(*)::integer from public.order_feedback f
      where f.restaurant_id = r.id and f.created_at >= v_from and f.created_at < v_to
        and f.rating <= 2),
    -- Guests who first left their details this week.
    (select count(*)::integer from public.guests g
      where g.restaurant_id = r.id and g.first_seen_at >= v_from and g.first_seen_at < v_to),
    -- Guests seen before this week who came back during it.
    (select count(distinct gv.guest_id)::integer
      from public.guest_visits gv
      join public.guests g on g.id = gv.guest_id
      where gv.restaurant_id = r.id and gv.created_at >= v_from and gv.created_at < v_to
        and g.first_seen_at < v_from),
    (select count(*)::integer from public.automation_sends s
      where s.restaurant_id = r.id and s.automation = 'review_request'
        and s.status = 'sent' and s.sent_at >= v_from and s.sent_at < v_to),
    (select count(*)::integer from public.guest_recovery_alerts a
      where a.restaurant_id = r.id and a.created_at >= v_from and a.created_at < v_to),
    (select count(*)::integer from public.ai_waiter_incidents i
      where i.restaurant_id = r.id and i.created_at >= v_from and i.created_at < v_to)
  from public.restaurants r
  where r.id = target_restaurant_id;
end;
$$;

comment on function public.get_weekly_digest(uuid, date) is
  'The Monday digest: one restaurant''s Monday–Sunday week (its own timezone) vs the week before — orders, order value, top dishes, private feedback, new and returning guests, review asks sent, unhappy-guest alerts, AI waiter incidents. Service role only.';

revoke execute on function public.get_weekly_digest(uuid, date) from public, anon, authenticated;
grant execute on function public.get_weekly_digest(uuid, date) to service_role;
