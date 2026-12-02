-- Kitchen-delay alerts (Batch 3, owner ops 1b).
--
-- The order ring (20261012090000) makes sure a NEW order is noticed. Once
-- it's accepted, nothing noticed an order that then sat: a ticket lost
-- under another, a dish that never went on, a pickup order nobody
-- started. The diner noticed, at the table, twenty-five minutes in.
--
-- An order is LATE when it is still pending, confirmed or preparing
-- kitchen_delay_minutes after the kitchen should have started it: after
-- it was placed, or for a pickup order after its ticket was released
-- (ticket_release_at — a 7pm pickup ordered at noon is not late at
-- 12:25). Ready orders are cooked and are the floor's business, not the
-- kitchen's. The threshold is per restaurant, 25 minutes by default; 0
-- turns the alerts off.
--
-- What happens to a late order:
--   * the kitchen's devices get ONE push for it ("Order #12 is running
--     late · Table 4 · 27 min"), through the same push machinery and the
--     same scheduler as the order ring — the existing pg_cron job wakes
--     when order_rings_due() says so, and that gate now also opens for a
--     late order not yet alerted. No new job, no new secret.
--   * the dashboard overview lists it under "needs attention" and the
--     kitchen board marks its card "Late" — both read live, so an order
--     stops being late the moment it moves on.
--
-- Once per order: push_dispatches (kind 'kitchen_delay', source_id the
-- order) is the claim, unique on (kind, source_id) as for every push.

alter table public.restaurant_settings
  add column kitchen_delay_minutes integer not null default 25,
  add constraint restaurant_settings_kitchen_delay_minutes_valid
    check (kitchen_delay_minutes = 0 or kitchen_delay_minutes between 5 and 180);

comment on column public.restaurant_settings.kitchen_delay_minutes is
  'Kitchen-delay alerts (20261207090000): minutes after an order should have started before it counts as late (push to kitchen devices, dashboard, kitchen board). 0 = off.';

alter table public.push_dispatches
  drop constraint push_dispatches_kind_valid;
alter table public.push_dispatches
  add constraint push_dispatches_kind_valid
    check (kind in ('order', 'table_request', 'kitchen_delay'));

-- Late orders, for one restaurant or (null) all of them. Internal: the
-- two functions below are its only callers.
create function public.kitchen_late_orders(p_restaurant_id uuid default null)
returns table (
  order_id uuid,
  restaurant_id uuid,
  order_number bigint,
  table_id uuid,
  status text,
  late_since timestamptz,
  minutes_waiting integer,
  threshold_minutes integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    o.id,
    o.restaurant_id,
    o.order_number::bigint,
    o.table_id,
    o.status,
    greatest(o.created_at, coalesce(o.ticket_release_at, o.created_at)),
    floor(extract(epoch from (
      now() - greatest(o.created_at, coalesce(o.ticket_release_at, o.created_at))
    )) / 60)::integer,
    rs.kitchen_delay_minutes
  from public.orders o
  join public.restaurant_settings rs on rs.restaurant_id = o.restaurant_id
  where o.status in ('pending', 'confirmed', 'preparing')
    and rs.kitchen_delay_minutes > 0
    and (p_restaurant_id is null or o.restaurant_id = p_restaurant_id)
    -- Inside the restaurant's threshold window, and not a forgotten
    -- order from yesterday that would alert at 3am.
    and greatest(o.created_at, coalesce(o.ticket_release_at, o.created_at))
        <= now() - make_interval(mins => rs.kitchen_delay_minutes)
    and greatest(o.created_at, coalesce(o.ticket_release_at, o.created_at))
        > now() - interval '6 hours';
$$;

comment on function public.kitchen_late_orders(uuid) is
  'Kitchen-delay alerts: orders still pending/confirmed/preparing past the restaurant''s kitchen_delay_minutes (from placement, or ticket release for pickup), within 6 hours. Internal; reached through claim_kitchen_delays() and get_late_kitchen_orders().';

revoke execute on function public.kitchen_late_orders(uuid) from public, anon, authenticated;
grant execute on function public.kitchen_late_orders(uuid) to service_role;

-- The dashboard's and kitchen board's read: any member of the restaurant
-- (the kitchen needs it most), nobody else.
create function public.get_late_kitchen_orders(p_restaurant_id uuid)
returns table (
  order_id uuid,
  order_number bigint,
  table_id uuid,
  status text,
  late_since timestamptz,
  minutes_waiting integer,
  threshold_minutes integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  if not coalesce(public.is_restaurant_member(p_restaurant_id), false) then
    raise exception 'KITCHEN_DELAY_FORBIDDEN' using errcode = '42501';
  end if;
  return query
  select l.order_id, l.order_number, l.table_id, l.status, l.late_since,
         l.minutes_waiting, l.threshold_minutes
  from public.kitchen_late_orders(p_restaurant_id) l
  order by l.late_since;
end;
$$;

comment on function public.get_late_kitchen_orders(uuid) is
  'Kitchen-delay alerts: a restaurant''s late orders, for its members (dashboard overview, kitchen board).';

revoke execute on function public.get_late_kitchen_orders(uuid) from public, anon;
grant execute on function public.get_late_kitchen_orders(uuid) to authenticated;

-- The scheduler's round: claims each late order's one alert. Service role.
create function public.claim_kitchen_delays()
returns table (order_id uuid, restaurant_id uuid, minutes_waiting integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with late as (
    select l.order_id, l.restaurant_id, l.minutes_waiting
    from public.kitchen_late_orders(null) l
  ),
  claimed as (
    insert into public.push_dispatches (restaurant_id, kind, source_id)
    select late.restaurant_id, 'kitchen_delay', late.order_id from late
    on conflict (kind, source_id) do nothing
    returning source_id
  )
  select late.order_id, late.restaurant_id, late.minutes_waiting
  from late
  join claimed on claimed.source_id = late.order_id;
end;
$$;

comment on function public.claim_kitchen_delays() is
  'Kitchen-delay alerts: claims one push per late order (push_dispatches kind kitchen_delay), so overlapping rounds alert each order once. Service role only.';

revoke execute on function public.claim_kitchen_delays() from public, anon, authenticated;
grant execute on function public.claim_kitchen_delays() to service_role;

-- The order-ring scheduler's gate (20261012090000, 20261012120000) also
-- opens for a late order that hasn't been alerted yet. Same signature.
create or replace function public.order_rings_due(
  p_interval_seconds integer default 30,
  p_window_minutes integer default 10
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return exists (
    select 1
    from public.push_dispatches d
    join public.orders o on o.id = d.source_id
    where d.kind = 'order'
      and o.status = 'pending'
      and o.created_at > now() - make_interval(mins => p_window_minutes)
      and coalesce(d.last_ring_at, d.created_at)
          <= now() - make_interval(secs => p_interval_seconds - 5)
  ) or exists (
    select 1
    from public.push_dispatches d
    join public.orders o on o.id = d.source_id
    where d.kind = 'order'
      and d.handled_notified_at is null
      and o.status <> 'pending'
      and d.created_at > now() - interval '60 minutes'
  ) or exists (
    select 1
    from public.kitchen_late_orders(null) l
    where not exists (
      select 1 from public.push_dispatches d
      where d.kind = 'kitchen_delay' and d.source_id = l.order_id
    )
  );
end;
$$;

revoke execute on function public.order_rings_due(integer, integer) from public, anon, authenticated;
grant execute on function public.order_rings_due(integer, integer) to service_role;
