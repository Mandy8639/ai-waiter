-- ---------------------------------------------------------------------
-- transition_order_status(): loyalty points can no longer veto a serve
-- (2026-12-13, the "Mark served" investigation).
--
-- This is the function definition from
-- 20261204090000_guest_rewards.sql (lines 1086-1232) re-applied
-- VERBATIM — signature, security attributes, comment and grants
-- included — with exactly one change: the served-only loyalty-points
-- block is wrapped in its own BEGIN ... EXCEPTION WHEN OTHERS
-- sub-block. If anything in that block ever fails (a drifted points
-- table, a constraint nobody foresaw), the failure is logged as a
-- WARNING naming the order, the points for that one order are
-- skipped, and the status change — the operational truth that the
-- food was served — still lands, history row and all. Bookkeeping
-- can be backfilled from order_status_history; a rolled-back serve
-- cannot.
--
-- The diff against the 20261204090000 body is four added lines:
-- "begin", "exception when others then", the RAISE WARNING, and the
-- closing "end;". Nothing else differs.
-- ---------------------------------------------------------------------

create or replace function public.transition_order_status(
  p_order_id uuid,
  p_target_status text
)
returns public.orders
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_order public.orders%rowtype;
  v_role text;
  v_actor_type text;
  v_previous_status text;

  v_guest_id uuid;
  v_rewards_enabled boolean;
  v_points_rate numeric(6, 2);
  v_points integer;
  v_event_id uuid;
begin
  if v_user_id is null then
    raise exception 'ORDER_TRANSITION_UNAUTHENTICATED: sign-in required' using errcode = '28000';
  end if;

  if p_target_status is null
    or p_target_status not in ('pending', 'confirmed', 'preparing', 'ready', 'served', 'cancelled')
  then
    raise exception 'ORDER_TRANSITION_INVALID_STATUS: unknown target status';
  end if;

  -- Row lock: the actual mechanism behind "two employees confirm the same
  -- order simultaneously -> exactly one succeeds." A concurrent second
  -- caller blocks here until the first transaction commits (or rolls back),
  -- then re-reads the row and sees the ALREADY-updated status —
  -- so its own attempted transition (e.g. preparing -> ready, when the
  -- order is now already 'ready') is evaluated against reality, not a
  -- stale read, and is rejected as invalid rather than double-applied.
  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'ORDER_TRANSITION_NOT_FOUND: order not found';
  end if;

  -- Restaurant membership and role, derived from auth.uid() against the
  -- order's OWN restaurant_id — never a client-supplied value. A customer
  -- (an anonymous-auth `authenticated` user, but with no restaurant_users
  -- row anywhere) always gets NULL here, which is what makes "a customer
  -- cannot call this function" true regardless of what order_id they try.
  v_role := public.current_restaurant_role(v_order.restaurant_id);
  if v_role is null then
    raise exception 'ORDER_TRANSITION_FORBIDDEN: not a member of this restaurant' using errcode = '42501';
  end if;

  -- Structural legality is checked before role permission, and reported
  -- with its own distinct error code — "that transition doesn't exist"
  -- (e.g. skipping a step, going backward, re-applying the same one twice,
  -- moving out of a terminal state) is a different fact from "you're not
  -- allowed to do that," and deserves a different message. An owner
  -- attempting pending -> served sees ORDER_TRANSITION_INVALID_TRANSITION,
  -- not a misleading "forbidden."
  if not public.is_valid_order_status_transition(v_order.status, p_target_status) then
    raise exception 'ORDER_TRANSITION_INVALID_TRANSITION: cannot move an order from % to %',
      v_order.status, p_target_status
      using errcode = '23514';
  end if;

  if not public.role_can_transition_order(v_role, v_order.status, p_target_status) then
    raise exception 'ORDER_TRANSITION_FORBIDDEN: % cannot move an order from % to %',
      v_role, v_order.status, p_target_status
      using errcode = '42501';
  end if;

  -- actor_type mirrors the caller's restaurant_users.role exactly (Batch 6
  -- widened the CHECK constraint to include 'kitchen' for this reason) —
  -- the audit trail should say what role acted, not a lossy approximation.
  v_actor_type := v_role;
  v_previous_status := v_order.status;

  update public.orders
  set status = p_target_status
  where id = p_order_id
  returning * into v_order;
  -- (trg_orders_enforce_status_transition re-validates this is structurally
  -- legal regardless of the role check above — defense in depth, see
  -- 20260824090100_order_status_transitions.sql.)

  insert into public.order_status_history (
    restaurant_id, order_id, previous_status, status, actor_type, actor_id
  )
  values (
    v_order.restaurant_id, v_order.id, v_previous_status, p_target_status, v_actor_type, v_user_id
  );

  -- Growth Suite A2: served is when the visit is complete, and a
  -- completed visit is what points are for. A cancelled order never
  -- passes through here with this target, so it can never earn.
  if p_target_status = 'served' then
    begin
    select gv.guest_id into v_guest_id
    from public.guest_visits gv
    where gv.session_id = v_order.customer_session_id;

    if v_guest_id is null then
      select grc.guest_id into v_guest_id
      from public.guest_reward_codes grc
      where grc.redeemed_order_id = v_order.id;
    end if;

    select rs.guest_rewards_enabled, rs.loyalty_points_per_dollar
    into v_rewards_enabled, v_points_rate
    from public.restaurant_settings rs
    where rs.restaurant_id = v_order.restaurant_id;

    v_points := floor(v_order.total * coalesce(v_points_rate, 0))::integer;

    if v_guest_id is not null
      and coalesce(v_rewards_enabled, false)
      and v_points > 0 then
      insert into public.guest_point_events (
        restaurant_id, guest_id, order_id, points
      ) values (
        v_order.restaurant_id, v_guest_id, v_order.id, v_points
      )
      on conflict (order_id) do nothing
      returning id into v_event_id;

      if v_event_id is not null then
        update public.guests
        set points = points + v_points
        where id = v_guest_id;
      end if;
    end if;
    exception when others then
      raise warning 'transition_order_status: loyalty points skipped for order %: %', v_order.id, sqlerrm;
    end;
  end if;

  return v_order;
end;
$$;

comment on function public.transition_order_status(uuid, text) is
  'The only path that changes an order''s status. Derives restaurant/role/current-status entirely server-side from auth.uid() and the order''s own row; row-locks the order for the duration of the check so concurrent transition attempts resolve to exactly one success. Since 20261204090000, a transition to ''served'' also credits the order''s guest their loyalty points (one guest_point_events row per order). See docs/database.md#order-state-machine-batch-6 and docs/security.md#order-status-transitions.';

revoke execute on function public.transition_order_status(uuid, text) from public;
grant execute on function public.transition_order_status(uuid, text) to authenticated;
