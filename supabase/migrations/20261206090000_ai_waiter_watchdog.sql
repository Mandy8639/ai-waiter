-- The AI waiter watchdog (Batch 3, owner ops 1c).
--
-- Until now a waiter turn that failed — the free model erroring, timing
-- out, going quiet, or a grounding guard refusing its answer — was a
-- line in the server logs and a fallback sentence on one diner's screen.
-- The owner never heard about it, so a waiter that had been failing all
-- evening looked, from the dashboard, exactly like one that hadn't.
--
-- ai_waiter_incidents records each such turn: which restaurant and table,
-- what kind of trouble, how long it took and which model was asked. No
-- message text, ever — the conversation is in ai_conversation_messages
-- under its own rules; this is a health log. Owners and managers read it
-- (the dashboard overview's "AI waiter" section and the daily summary
-- email's count); nobody writes it directly.
--
-- WHO WRITES IT. The waiter's own server code, at the end of a turn,
-- through record_ai_waiter_incident() on the diner's request-scoped
-- client — the same trust model as create_table_request(): the caller's
-- active session decides the restaurant and table, never an argument.
-- A diner could therefore only ever log incidents against the table
-- they are sitting at, and only so many: 30 an hour per session, past
-- which the function quietly records nothing (the Batch 8 throttle
-- pattern; a quiet no rather than an error, because the turn it rides
-- on must never fail over its own health report).

create table public.ai_waiter_incidents (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  table_id uuid,
  session_id uuid references public.customer_sessions (id) on delete set null,
  kind text not null,
  latency_ms integer not null default 0,
  model text,
  created_at timestamptz not null default now(),

  constraint ai_waiter_incidents_kind_valid check (
    kind in ('provider_error', 'slow_reply', 'guard_fallback', 'tool_limit', 'no_answer')
  ),
  constraint ai_waiter_incidents_latency_sane
    check (latency_ms between 0 and 3600000),
  constraint ai_waiter_incidents_model_length
    check (model is null or length(model) <= 200),
  constraint ai_waiter_incidents_table_same_restaurant
    foreign key (restaurant_id, table_id)
    references public.tables (restaurant_id, id) on delete cascade
);

create index ai_waiter_incidents_restaurant_created_idx
  on public.ai_waiter_incidents (restaurant_id, created_at desc);

create index ai_waiter_incidents_session_created_idx
  on public.ai_waiter_incidents (session_id, created_at desc);

comment on table public.ai_waiter_incidents is
  'AI waiter watchdog (20261206090000): one row per waiter turn that failed, fell back, or was abnormally slow. No message text. Owners/managers read; written only by record_ai_waiter_incident() from the diner''s own session.';

alter table public.ai_waiter_incidents enable row level security;

create policy "ai_waiter_incidents_select_owner_manager"
  on public.ai_waiter_incidents
  for select
  to authenticated
  using (public.is_restaurant_manager_or_owner(restaurant_id));

-- No INSERT/UPDATE/DELETE policy: the function below is the only way in.

create function public.record_ai_waiter_incident(
  p_kind text,
  p_latency_ms integer,
  p_model text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.customer_sessions;
  v_recent integer;
begin
  if p_kind not in ('provider_error', 'slow_reply', 'guard_fallback', 'tool_limit', 'no_answer') then
    raise exception 'AI_INCIDENT_INVALID_KIND' using errcode = '22023';
  end if;

  -- The caller's own active session, by auth.uid() — never a parameter.
  select * into v_session
  from public.customer_sessions
  where user_id = auth.uid()
    and status = 'active'
    and expires_at > now();

  if v_session.id is null then
    return false;
  end if;

  select count(*) into v_recent
  from public.ai_waiter_incidents
  where session_id = v_session.id
    and created_at > now() - interval '1 hour';
  if v_recent >= 30 then
    return false;
  end if;

  insert into public.ai_waiter_incidents (
    restaurant_id, table_id, session_id, kind, latency_ms, model
  ) values (
    v_session.restaurant_id,
    v_session.table_id,
    v_session.id,
    p_kind,
    greatest(0, least(coalesce(p_latency_ms, 0), 3600000)),
    left(p_model, 200)
  );
  return true;
end;
$$;

comment on function public.record_ai_waiter_incident(text, integer, text) is
  'AI waiter watchdog: logs a troubled waiter turn against the caller''s own active session''s restaurant and table. Capped at 30 an hour per session (quietly records nothing past it).';

revoke execute on function public.record_ai_waiter_incident(text, integer, text) from public, anon;
grant execute on function public.record_ai_waiter_incident(text, integer, text) to authenticated;

-- For the daily summary email: how many troubled turns in the
-- restaurant's own local day (the get_daily_summary() day rule).
create function public.count_ai_waiter_incidents(
  target_restaurant_id uuid,
  p_day date
)
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tz text;
begin
  select r.timezone into v_tz from public.restaurants r where r.id = target_restaurant_id;
  if v_tz is null then
    return 0;
  end if;
  return (
    select count(*)::integer
    from public.ai_waiter_incidents i
    where i.restaurant_id = target_restaurant_id
      and i.created_at >= (p_day::timestamp) at time zone v_tz
      and i.created_at < ((p_day + 1)::timestamp) at time zone v_tz
  );
end;
$$;

comment on function public.count_ai_waiter_incidents(uuid, date) is
  'AI waiter watchdog: troubled waiter turns in one restaurant''s local day, for the daily summary email. Service role only.';

revoke execute on function public.count_ai_waiter_incidents(uuid, date) from public, anon, authenticated;
grant execute on function public.count_ai_waiter_incidents(uuid, date) to service_role;
