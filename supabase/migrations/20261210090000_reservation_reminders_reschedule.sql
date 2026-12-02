-- Reservation reminders, the no-show follow-up, and rescheduling
-- (Batch 3, owner ops 1d).
--
-- RESCHEDULING. Since 20260829110000 a booking's time and table were
-- immutable — "cancel and create a new reservation instead" — because
-- the double-booking check ran only at creation. reschedule_reservation()
-- moves a confirmed booking (time and/or table) or a pending request
-- (time only; it has no table yet) through the SAME 90-minute conflict
-- check, excluding the booking itself, under the same per-table lock.
-- The immutability trigger still refuses every other path: it now lets
-- a change through only when the function has said so for this
-- transaction (app.reservation_reschedule), and nothing but the function
-- can write reservations at all (RLS grants SELECT only).
--
-- REMINDERS are transactional: a guest who gave an email at booking gets
-- one reminder for a confirmed booking, between 26 and 2 hours before it.
-- Rescheduled bookings get a reminder for the new time (the once-only key
-- includes the time).
--
-- THE NO-SHOW FOLLOW-UP is opt-in, by a separate checkbox
-- (followup_consent_at — owner-confirmed policy): a booking marked
-- no-show whose guest agreed, and gave an email, gets one "we missed you
-- — would you like to rebook?" email. Not to a guest who has since
-- unsubscribed from that restaurant's email (20261209090000).
--
-- Every message is logged in reservation_messages with a status and a
-- reason, sent or not. The sending is the hourly guest-messages sweep's
-- (the review-requests route, 20261205090000), whose scheduler gate now
-- also opens for a reservation message that is due.

alter table public.reservations
  add column followup_consent_at timestamptz;

comment on column public.reservations.followup_consent_at is
  'The guest agreed (a separate checkbox) to one follow-up email if they miss this booking (20261210090000). Null = no follow-up, ever.';

-- The immutability trigger, with one door: the reschedule function.
create or replace function public.enforce_reservation_immutable_fields()
returns trigger
language plpgsql
as $$
declare
  v_rescheduling boolean := coalesce(current_setting('app.reservation_reschedule', true), '') = 'on';
begin
  if new.restaurant_id <> old.restaurant_id then
    raise exception 'reservations: restaurant and reservation time are immutable after creation';
  end if;
  if new.reservation_time <> old.reservation_time and not v_rescheduling then
    raise exception 'reservations: restaurant and reservation time are immutable after creation — move a booking with reschedule_reservation()';
  end if;
  if old.table_id is not null
     and new.table_id is distinct from old.table_id
     and not v_rescheduling then
    raise exception 'reservations: the table is immutable once assigned — move a booking with reschedule_reservation()';
  end if;
  return new;
end;
$$;

create function public.reschedule_reservation(
  p_reservation_id uuid,
  p_table_id uuid,
  p_reservation_time timestamptz
)
returns public.reservations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reservation public.reservations%rowtype;
  v_role text;
  v_table uuid;
begin
  select * into v_reservation
  from public.reservations
  where id = p_reservation_id
  for update;

  if v_reservation.id is null then
    raise exception 'RESERVATION_NOT_FOUND: reservation not found';
  end if;

  v_role := public.current_restaurant_role(v_reservation.restaurant_id);
  if v_role is null or v_role not in ('owner', 'manager', 'staff') then
    raise exception 'RESERVATION_FORBIDDEN: insufficient role' using errcode = '42501';
  end if;

  if v_reservation.status not in ('pending', 'confirmed') then
    raise exception 'RESERVATION_NOT_RESCHEDULABLE: only an upcoming booking or request can be moved' using errcode = '22023';
  end if;
  if p_reservation_time is null or p_reservation_time < now() - interval '5 minutes' then
    raise exception 'RESERVATION_INVALID_TIME: choose a time that hasn''t passed' using errcode = '22023';
  end if;

  if v_reservation.status = 'pending' then
    -- A request has no table until someone accepts it.
    v_table := null;
  else
    v_table := coalesce(p_table_id, v_reservation.table_id);
    if not exists (
      select 1 from public.tables
      where id = v_table and restaurant_id = v_reservation.restaurant_id and is_active
    ) then
      raise exception 'RESERVATION_TABLE_NOT_FOUND: table not found for this restaurant';
    end if;

    perform pg_advisory_xact_lock(hashtext(v_table::text));

    -- The create_reservation() rule, minus the booking itself.
    if exists (
      select 1 from public.reservations
      where table_id = v_table
        and id <> v_reservation.id
        and status in ('confirmed', 'seated')
        and reservation_time > (p_reservation_time - interval '90 minutes')
        and reservation_time < (p_reservation_time + interval '90 minutes')
    ) then
      raise exception 'RESERVATION_TABLE_CONFLICT: this table already has a reservation within 90 minutes of the requested time'
        using errcode = '23514';
    end if;
  end if;

  perform set_config('app.reservation_reschedule', 'on', true);
  update public.reservations
  set reservation_time = p_reservation_time,
      table_id = v_table
  where id = v_reservation.id
  returning * into v_reservation;
  perform set_config('app.reservation_reschedule', 'off', true);

  return v_reservation;
end;
$$;

comment on function public.reschedule_reservation(uuid, uuid, timestamptz) is
  'Moves an upcoming booking (time and/or table) or a pending request (time) through the same 90-minute double-booking check as create_reservation(), excluding itself. owner/manager/staff of that restaurant. The only path that changes a booking''s time or table.';

revoke execute on function public.reschedule_reservation(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.reschedule_reservation(uuid, uuid, timestamptz) to authenticated;

-- The follow-up checkbox: set by the guest who made the request, or by
-- front-of-house staff recording what a phoning guest said.
create function public.set_reservation_followup_consent(
  p_reservation_id uuid,
  p_consent boolean
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reservation public.reservations%rowtype;
begin
  select * into v_reservation from public.reservations where id = p_reservation_id;
  if v_reservation.id is null
     or not (
       v_reservation.created_by = auth.uid()
       or coalesce(public.current_restaurant_role(v_reservation.restaurant_id) in ('owner', 'manager', 'staff'), false)
     ) then
    raise exception 'RESERVATION_NOT_FOUND: reservation not found' using errcode = '42501';
  end if;

  update public.reservations
  set followup_consent_at = case when coalesce(p_consent, false) then coalesce(followup_consent_at, now()) end
  where id = v_reservation.id;
end;
$$;

comment on function public.set_reservation_followup_consent(uuid, boolean) is
  'Records (or withdraws) the guest''s opt-in to one no-show follow-up email. The guest who requested the booking, or its restaurant''s front of house.';

revoke execute on function public.set_reservation_followup_consent(uuid, boolean) from public, anon;
grant execute on function public.set_reservation_followup_consent(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- The message log.
-- ---------------------------------------------------------------------

create table public.reservation_messages (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  reservation_id uuid not null references public.reservations (id) on delete cascade,
  kind text not null,
  -- The booking time the message was about: a reschedule is a new
  -- reminder, never a repeat of the old one.
  reservation_time timestamptz not null,
  status text not null,
  reason text not null,
  sent_at timestamptz,
  provider_message_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint reservation_messages_kind_valid check (kind in ('reminder', 'no_show_followup')),
  constraint reservation_messages_status_valid check (status in ('pending', 'sent', 'failed', 'skipped')),
  constraint reservation_messages_reason_length check (length(reason) between 1 and 60),
  constraint reservation_messages_error_length check (error is null or length(error) <= 500)
);

create unique index reservation_messages_once
  on public.reservation_messages (reservation_id, kind, reservation_time);

create index reservation_messages_restaurant_created_idx
  on public.reservation_messages (restaurant_id, created_at desc);

comment on table public.reservation_messages is
  'Reservation reminders and no-show follow-ups (20261210090000): one row per message decided, sent or skipped, with why. Once per (booking, kind, booking time). Front of house reads; only the definer functions write.';

create trigger trg_reservation_messages_set_updated_at
  before update on public.reservation_messages
  for each row
  execute function public.set_updated_at();

alter table public.reservation_messages enable row level security;

create policy "reservation_messages_select_front_of_house"
  on public.reservation_messages
  for select
  to authenticated
  using (public.current_restaurant_role(restaurant_id) in ('owner', 'manager', 'staff'));

-- Messages due now. Internal.
create function public.reservation_messages_candidates()
returns table (
  reservation_id uuid,
  restaurant_id uuid,
  kind text,
  reservation_time timestamptz,
  unsubscribed boolean
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select r.id, r.restaurant_id, 'reminder', r.reservation_time, false
  from public.reservations r
  where r.status = 'confirmed'
    and r.customer_email is not null
    and r.reservation_time > now() + interval '2 hours'
    and r.reservation_time <= now() + interval '26 hours'
    and not exists (
      select 1 from public.reservation_messages m
      where m.reservation_id = r.id and m.kind = 'reminder'
        and m.reservation_time = r.reservation_time
    )
  union all
  select r.id, r.restaurant_id, 'no_show_followup', r.reservation_time,
    exists (
      select 1 from public.guests g
      where g.restaurant_id = r.restaurant_id
        and lower(g.email) = lower(r.customer_email)
        and g.email_unsubscribed_at is not null
        and g.email_consent_at is null
    )
  from public.reservations r
  where r.status = 'no_show'
    and r.followup_consent_at is not null
    and r.customer_email is not null
    and r.updated_at > now() - interval '48 hours'
    and not exists (
      select 1 from public.reservation_messages m
      where m.reservation_id = r.id and m.kind = 'no_show_followup'
    );
$$;

revoke execute on function public.reservation_messages_candidates() from public, anon, authenticated;
grant execute on function public.reservation_messages_candidates() to service_role;

-- Decides, logs and claims each due message; returns what to send.
create function public.claim_reservation_messages(
  p_email_configured boolean,
  p_limit integer default 50
)
returns table (
  message_id uuid,
  kind text,
  restaurant_id uuid,
  restaurant_name text,
  restaurant_slug text,
  timezone text,
  customer_name text,
  customer_email text,
  party_size integer,
  reservation_time timestamptz
)
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_candidate record;
  v_status text;
  v_reason text;
  v_id uuid;
begin
  for v_candidate in
    select * from public.reservation_messages_candidates()
    limit greatest(1, least(coalesce(p_limit, 50), 200))
  loop
    if v_candidate.unsubscribed then
      v_status := 'skipped'; v_reason := 'unsubscribed';
    elsif not coalesce(p_email_configured, false) then
      v_status := 'skipped'; v_reason := 'email_not_configured';
    else
      v_status := 'pending';
      v_reason := case v_candidate.kind
        when 'reminder' then 'booking_reminder'
        else 'no_show_opted_in'
      end;
    end if;

    v_id := null;
    insert into public.reservation_messages (
      restaurant_id, reservation_id, kind, reservation_time, status, reason
    ) values (
      v_candidate.restaurant_id, v_candidate.reservation_id, v_candidate.kind,
      v_candidate.reservation_time, v_status, v_reason
    )
    on conflict (reservation_id, kind, reservation_time) do nothing
    returning id into v_id;

    if v_id is null or v_status <> 'pending' then
      continue;
    end if;

    return query
    select v_id, v_candidate.kind, rest.id, rest.name, rest.slug, rest.timezone,
           r.customer_name, r.customer_email, r.party_size, r.reservation_time
    from public.reservations r
    join public.restaurants rest on rest.id = r.restaurant_id
    where r.id = v_candidate.reservation_id;
  end loop;
end;
$$;

comment on function public.claim_reservation_messages(boolean, integer) is
  'Reservation reminders and no-show follow-ups: decides and logs each due message once (per booking, kind and booking time) and returns those to send. Service role only.';

revoke execute on function public.claim_reservation_messages(boolean, integer) from public, anon, authenticated;
grant execute on function public.claim_reservation_messages(boolean, integer) to service_role;

create function public.record_reservation_message(
  p_message_id uuid,
  p_ok boolean,
  p_provider_message_id text,
  p_error text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.reservation_messages
  set status = case when p_ok then 'sent' else 'failed' end,
      sent_at = case when p_ok then now() end,
      provider_message_id = case when p_ok then left(p_provider_message_id, 200) end,
      error = case when p_ok then null else left(coalesce(p_error, 'unknown'), 500) end
  where id = p_message_id and status = 'pending';
end;
$$;

revoke execute on function public.record_reservation_message(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.record_reservation_message(uuid, boolean, text, text) to service_role;

-- The hourly guest-messages scheduler (20261205090000) also wakes for a
-- reservation message. Same signature and grants.
create or replace function public.review_requests_due()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return exists (select 1 from public.review_request_candidates())
    or exists (
      select 1
      from public.automation_sends s
      where s.automation = 'review_request'
        and s.status = 'held'
        and (s.released_at is not null or s.hold_until <= now())
    )
    or exists (select 1 from public.reservation_messages_candidates());
end;
$$;

revoke execute on function public.review_requests_due() from public, anon, authenticated;
grant execute on function public.review_requests_due() to service_role;
