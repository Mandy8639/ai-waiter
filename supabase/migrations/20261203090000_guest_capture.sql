-- Growth Suite, Batch 1 (A1): guest capture and the Guest Book.
--
-- WHY THIS SHAPE. A diner who scans the table QR can leave their name,
-- phone, email and birthday in exchange for a free appetizer on their
-- next visit. That makes `guests` the first table in this schema holding
-- a diner's contact details, so it is treated the way
-- restaurant_wifi (20261201090000) treats its password:
--
--   * Writes happen only inside capture_guest(), which takes NOTHING
--     about the restaurant or the guest's identity from the client: the
--     caller's own active customer session decides the restaurant, the
--     table and the visit, exactly like restaurant_wifi_for_guest().
--   * Reads are owner/manager only (the SELECT policy below) — a guest's
--     phone number is not floor information, so staff and kitchen roles
--     see nothing, matching Feedback's "comments can name staff" rule.
--   * There is no INSERT/UPDATE/DELETE policy at all: no client writes
--     this table directly.
--
-- A "visit" is one customer session that captured. guest_visits carries
-- one row per session (unique), so a repeat capture inside the same
-- sitting updates the guest's details but never counts twice, and a new
-- sitting with the same phone is the same guest with visit_count + 1 —
-- the merge the spec asks for, enforced by the unique index on
-- (restaurant_id, phone_e164) rather than by application care.
--
-- The per-restaurant switch lives on restaurant_settings, with the other
-- operational toggles: guest_capture_enabled. capture_guest() refuses
-- while it is off, so the dashboard toggle is the real control, not a
-- display preference.
--
-- Abuse: capture is a public-facing write, so it gets the Batch 8
-- treatment — a per-table count over a short window, scoped to the
-- table rather than an IP address for the reasons in
-- docs/production-audit.md ("Why not IP address"). Session creation is
-- already throttled the same way; this caps captures per table even if
-- sessions are reused across devices.

alter table public.restaurant_settings
  add column guest_capture_enabled boolean not null default true;

comment on column public.restaurant_settings.guest_capture_enabled is
  'Growth Suite A1: whether diners at this restaurant are offered the guest-capture card (free appetizer next visit) on the menu. Enforced inside capture_guest(), not just hidden in the UI.';

create table public.guests (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name text not null,
  phone_e164 text not null,
  email text,
  -- Month and day only, 'MM-DD': a birthday offer needs no year, and not
  -- collecting one is deliberate (less to leak, nothing to be wrong by).
  birthday_md text,
  sms_consent_at timestamptz,
  email_consent_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_visit_at timestamptz not null default now(),
  visit_count integer not null default 0,
  -- Loyalty points land with Growth Suite PR 2; the column exists now so
  -- that PR is a behaviour change, not a schema change. Nothing in this
  -- migration or its callers ever moves it off 0.
  points integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint guests_phone_e164 check (phone_e164 ~ '^\+[0-9]{7,15}$'),
  constraint guests_birthday_md_valid check (
    birthday_md is null
    or (
      birthday_md ~ '^[0-9]{2}-[0-9]{2}$'
      and substring(birthday_md, 1, 2)::int between 1 and 12
      and substring(birthday_md, 4, 2)::int between 1 and 31
    )
  ),
  constraint guests_visit_count_nonnegative check (visit_count >= 0),
  constraint guests_points_nonnegative check (points >= 0),
  -- Tenant-scoped relations (guest_visits below) reference the pair, the
  -- same protection customer_sessions gets for its table.
  constraint guests_restaurant_id_unique unique (restaurant_id, id)
);

-- One guest per phone per restaurant: the merge key.
create unique index guests_restaurant_phone_unique
  on public.guests (restaurant_id, phone_e164);

create index guests_restaurant_last_visit_idx
  on public.guests (restaurant_id, last_visit_at desc);

comment on table public.guests is
  'Growth Suite A1 (20261203090000): diners who left their details for a free appetizer next visit. Written only by capture_guest(); readable only by the restaurant''s owners and managers. One row per (restaurant, phone).';

create trigger trg_guests_set_updated_at
  before update on public.guests
  for each row
  execute function public.set_updated_at();

alter table public.guests enable row level security;

create policy "guests_select_owner_manager"
  on public.guests
  for select
  to authenticated
  using (public.is_restaurant_manager_or_owner(restaurant_id));

-- No INSERT/UPDATE/DELETE policy: capture_guest() (SECURITY DEFINER) is
-- the only write path, and it derives everything from the caller's own
-- session.

create table public.guest_visits (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  guest_id uuid not null,
  -- One visit per customer session, ever: the uniqueness is what makes a
  -- re-capture inside one sitting a merge rather than a second visit.
  session_id uuid not null unique references public.customer_sessions (id) on delete cascade,
  table_id uuid not null,
  created_at timestamptz not null default now(),

  constraint guest_visits_guest_same_restaurant
    foreign key (restaurant_id, guest_id)
    references public.guests (restaurant_id, id)
    on delete cascade,
  constraint guest_visits_table_same_restaurant
    foreign key (restaurant_id, table_id)
    references public.tables (restaurant_id, id)
    on delete cascade
);

create index guest_visits_restaurant_created_idx
  on public.guest_visits (restaurant_id, created_at desc);

comment on table public.guest_visits is
  'Growth Suite A1 (20261203090000): one row per customer session that captured a guest. Backs visit_count, the "already captured this sitting" check and the per-table capture throttle. No policies: read and written only inside the capture functions.';

alter table public.guest_visits enable row level security;

-- No policies on guest_visits at all: it is an internal ledger for the
-- two functions below, never a client surface.

-- Captures allowed per table per window before capture_guest() refuses.
-- Mirrors the session-creation default (30 per 5 minutes): generous for
-- a real table, far below anything a script needs.
-- (Kept as literals here; the Batch 8 RPCs do the same.)

create function public.capture_guest(
  p_name text,
  p_phone_e164 text,
  p_email text,
  p_birthday_md text,
  p_sms_consent boolean,
  p_email_consent boolean
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.customer_sessions%rowtype;
  v_enabled boolean;
  v_recent integer;
  v_guest_id uuid;
  v_visit_id uuid;
begin
  -- The caller's own active session decides everything; nothing about
  -- the restaurant or table is taken from the client.
  select * into v_session
  from public.customer_sessions cs
  where cs.user_id = auth.uid()
    and cs.status = 'active'
    and cs.expires_at > now()
  limit 1;

  if not found then
    raise exception 'GUEST_CAPTURE_NO_SESSION';
  end if;

  select rs.guest_capture_enabled into v_enabled
  from public.restaurant_settings rs
  where rs.restaurant_id = v_session.restaurant_id;

  if not coalesce(v_enabled, false) then
    raise exception 'GUEST_CAPTURE_DISABLED';
  end if;

  -- Batch 8 pattern: per-table, short window, never per-IP.
  select count(*) into v_recent
  from public.guest_visits gv
  where gv.table_id = v_session.table_id
    and gv.created_at > now() - interval '5 minutes';

  if v_recent >= 30 then
    raise exception 'GUEST_CAPTURE_RATE_LIMITED';
  end if;

  -- Merge on (restaurant, phone): a returning guest updates the details
  -- they just gave and keeps everything they gave before. Consent
  -- timestamps are only ever set, never cleared, by a capture — a guest
  -- unticking a box on a later visit is not a withdrawal flow, and
  -- silently dropping a recorded consent would be worse than keeping it.
  insert into public.guests as g (
    restaurant_id, name, phone_e164, email, birthday_md,
    sms_consent_at, email_consent_at
  )
  values (
    v_session.restaurant_id,
    btrim(p_name),
    p_phone_e164,
    nullif(btrim(lower(p_email)), ''),
    p_birthday_md,
    case when p_sms_consent then now() else null end,
    case when p_email_consent then now() else null end
  )
  on conflict (restaurant_id, phone_e164) do update
  set name = excluded.name,
      email = coalesce(excluded.email, g.email),
      birthday_md = coalesce(excluded.birthday_md, g.birthday_md),
      sms_consent_at = coalesce(g.sms_consent_at, excluded.sms_consent_at),
      email_consent_at = coalesce(g.email_consent_at, excluded.email_consent_at)
  returning id into v_guest_id;

  -- One visit per session: a re-capture in the same sitting inserts
  -- nothing here, so visit_count and last_visit_at only move on a
  -- genuinely new sitting.
  insert into public.guest_visits (restaurant_id, guest_id, session_id, table_id)
  values (v_session.restaurant_id, v_guest_id, v_session.id, v_session.table_id)
  on conflict (session_id) do nothing
  returning id into v_visit_id;

  if v_visit_id is not null then
    update public.guests
    set visit_count = visit_count + 1,
        last_visit_at = now()
    where id = v_guest_id;
  end if;

  return v_guest_id;
end;
$$;

revoke execute on function public.capture_guest(text, text, text, text, boolean, boolean) from public, anon;
grant execute on function public.capture_guest(text, text, text, text, boolean, boolean) to authenticated, service_role;

-- What the menu page needs before it offers the card: is capture on for
-- the restaurant this session is seated at, and has this sitting already
-- captured? Returns no row for a caller with no active session.
create function public.guest_capture_state()
returns table (restaurant_id uuid, enabled boolean, captured boolean)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return query
    select
      cs.restaurant_id,
      coalesce(rs.guest_capture_enabled, false),
      exists (
        select 1 from public.guest_visits gv where gv.session_id = cs.id
      )
    from public.customer_sessions cs
    left join public.restaurant_settings rs
      on rs.restaurant_id = cs.restaurant_id
    where cs.user_id = auth.uid()
      and cs.status = 'active'
      and cs.expires_at > now()
    limit 1;
end;
$$;

revoke execute on function public.guest_capture_state() from public, anon;
grant execute on function public.guest_capture_state() to authenticated, service_role;
