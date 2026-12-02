-- One-click unsubscribe for guest email (Growth Suite follow-up).
--
-- Guests get three kinds of email from a restaurant: the welcome-reward
-- code (A2), the review ask (A3) and, when an owner sends one, an
-- apology (A3). Each went only to a guest who ticked the email box — but
-- nothing in the email let them untick it. Now every guest email carries
-- a link, and the List-Unsubscribe / List-Unsubscribe-Post headers
-- (RFC 8058) that put a one-click "Unsubscribe" in Gmail and Apple Mail.
--
-- THE TOKEN IS THE CREDENTIAL. guests.unsubscribe_token is a random uuid
-- per guest (122 random bits), unique, never shown anywhere but that
-- guest's own emails. Whoever holds it can do exactly one thing: stop
-- that guest's email from that restaurant. Nothing is readable through
-- it beyond the restaurant's name. A guest is not a user — they have no
-- account to sign in with — so these two functions are anon-callable by
-- design (tests/integration/db/function-grants.test.ts, ANON_BY_DESIGN).
--
-- WHAT UNSUBSCRIBING DOES. Clears email_consent_at (the one field every
-- guest-email path already checks before sending: the review sweep, the
-- apology, the welcome copy) and stamps email_unsubscribed_at so the
-- owner's Guest Book can say so. It does not delete the guest: their
-- visits, points and live code stay theirs. A guest who later ticks the
-- email box again at the table has re-consented, deliberately; that is
-- capture_guest()'s existing rule and it stays.
--
-- ABUSE. Guessing a token is hopeless, but the endpoint is public, so it
-- gets the Batch 8 treatment anyway: every unknown-token attempt is
-- noted in guest_unsubscribe_misses, and past 300 misses in ten minutes
-- across the platform the functions answer "not found" without looking
-- — an enumeration flood can't turn into a database load. The miss is
-- noted by returning normally rather than raising, so the note isn't
-- rolled back with the refusal (the Batch 8 signal pattern).

alter table public.guests
  add column unsubscribe_token uuid not null default gen_random_uuid(),
  add column email_unsubscribed_at timestamptz;

create unique index guests_unsubscribe_token_unique
  on public.guests (unsubscribe_token);

comment on column public.guests.unsubscribe_token is
  'One-click unsubscribe (20261209090000): the credential in this guest''s email links. Stops their email from this restaurant; reveals nothing.';
comment on column public.guests.email_unsubscribed_at is
  'When the guest last unsubscribed from email (20261209090000). email_consent_at is cleared at the same moment.';

create table public.guest_unsubscribe_misses (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now()
);

create index guest_unsubscribe_misses_created_idx
  on public.guest_unsubscribe_misses (created_at desc);

comment on table public.guest_unsubscribe_misses is
  'Throttle ledger for the public unsubscribe functions: one row per unknown token tried. No token, no address, nothing else. RLS on, no policies.';

alter table public.guest_unsubscribe_misses enable row level security;
-- No policies: written and read only by the two functions below.

-- What the confirmation page shows: whose emails these are, and whether
-- they're already stopped. Null for an unknown token.
create function public.guest_unsubscribe_preview(p_token uuid)
returns table (restaurant_name text, already_unsubscribed boolean)
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_guest public.guests%rowtype;
begin
  if (select count(*) from public.guest_unsubscribe_misses
      where created_at > now() - interval '10 minutes') >= 300 then
    return;
  end if;

  select * into v_guest from public.guests where unsubscribe_token = p_token;
  if v_guest.id is null then
    insert into public.guest_unsubscribe_misses default values;
    return;
  end if;

  return query
  select r.name, v_guest.email_consent_at is null
  from public.restaurants r
  where r.id = v_guest.restaurant_id;
end;
$$;

comment on function public.guest_unsubscribe_preview(uuid) is
  'One-click unsubscribe: the restaurant name and current state for a guest''s token, or no row. Anon-callable by design (a guest has no account); throttled on misses.';

revoke execute on function public.guest_unsubscribe_preview(uuid) from public;
grant execute on function public.guest_unsubscribe_preview(uuid) to anon, authenticated, service_role;

-- The unsubscribe itself. Idempotent: unsubscribing twice is fine.
-- Returns the restaurant's name, or null for an unknown token.
create function public.unsubscribe_guest_email(p_token uuid)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_guest public.guests%rowtype;
  v_name text;
begin
  if (select count(*) from public.guest_unsubscribe_misses
      where created_at > now() - interval '10 minutes') >= 300 then
    return null;
  end if;

  select * into v_guest from public.guests where unsubscribe_token = p_token;
  if v_guest.id is null then
    insert into public.guest_unsubscribe_misses default values;
    return null;
  end if;

  update public.guests
  set email_consent_at = null,
      email_unsubscribed_at = coalesce(
        case when email_consent_at is null then email_unsubscribed_at end,
        now()
      )
  where id = v_guest.id;

  select r.name into v_name from public.restaurants r where r.id = v_guest.restaurant_id;
  return v_name;
end;
$$;

comment on function public.unsubscribe_guest_email(uuid) is
  'One-click unsubscribe: clears the token''s guest''s email consent (every guest-email path checks it) and stamps email_unsubscribed_at. Idempotent. Anon-callable by design; throttled on misses.';

revoke execute on function public.unsubscribe_guest_email(uuid) from public;
grant execute on function public.unsubscribe_guest_email(uuid) to anon, authenticated, service_role;

-- The welcome-reward email is sent from the diner's own capture request,
-- whose client can't read guests (owner/manager RLS). This hands the
-- caller the token of the guest THEY just captured as — their own link,
-- for their own email — and nothing for anyone else.
create function public.my_guest_unsubscribe_token()
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_token uuid;
begin
  select g.unsubscribe_token into v_token
  from public.customer_sessions cs
  join public.guest_visits gv on gv.session_id = cs.id
  join public.guests g on g.id = gv.guest_id
  where cs.user_id = auth.uid()
    and cs.status = 'active'
    and cs.expires_at > now();
  return v_token;
end;
$$;

comment on function public.my_guest_unsubscribe_token() is
  'One-click unsubscribe: the unsubscribe token of the guest the caller captured as in their own active session, for the link in their welcome email. Nothing for anyone else.';

revoke execute on function public.my_guest_unsubscribe_token() from public, anon;
grant execute on function public.my_guest_unsubscribe_token() to authenticated;

-- The review sweep's emails need each guest's link too. Service role.
create function public.guest_unsubscribe_token_for_send(p_send_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select g.unsubscribe_token
  from public.automation_sends s
  join public.guests g on g.id = s.guest_id
  where s.id = p_send_id;
$$;

comment on function public.guest_unsubscribe_token_for_send(uuid) is
  'One-click unsubscribe: the token for the guest an automation_sends row is about, for the review sweep''s email. Service role only.';

revoke execute on function public.guest_unsubscribe_token_for_send(uuid) from public, anon, authenticated;
grant execute on function public.guest_unsubscribe_token_for_send(uuid) to service_role;
