-- Growth Suite, Batch 1 (A3): review requests and unhappy-guest recovery.
--
-- About two hours after a visit's food is served, a guest who left their
-- email and ticked the email box (A1, 20261203090000) is emailed the
-- restaurant's Google review link — once per visit, ever, enforced here
-- by a unique index rather than by application care.
--
-- EVERY GUEST IS ASKED, WHATEVER THEY RATED. Google's review policy
-- forbids "review gating" — asking only happy customers to post
-- publicly — and 20261130090000_google_review_link.sql already holds
-- the on-page link to that rule. So a rating never decides WHETHER the
-- ask goes out. A 1–2 star rating decides WHO HEARS FIRST: the owner
-- gets an alert with the feedback and a drafted apology, and that
-- guest's ask is held until the owner acts — it rides along with the
-- apology the owner sends, goes out on its own when the owner dismisses
-- the alert, and goes out anyway after 48 hours if the owner never
-- does. Nothing reaches the guest without either the owner's send or
-- that timer; the apology itself is never sent by the system.
--
-- THE PIECES
--   * restaurant_settings.review_requests_enabled — the hub's switch.
--     Off by default, and it cannot be turned on without a Google
--     review link (restaurants.google_review_url, the link the owner
--     already sets for the on-page prompt — one link, not two).
--   * automation_sends — the log: one row per (automation, guest,
--     visit), every send AND every skip, with its reason. The unique
--     index is the once-per-visit rule.
--   * guest_recovery_alerts — the owner's inbox for unhappy guests:
--     one per visit, carrying the drafted apology the owner edits.
--   * claim_review_requests() — the sweep's one database call: decides
--     and logs each due visit atomically and hands the application the
--     emails to send. Service role only.
--   * The owner's side: set_review_requests_enabled(),
--     save_recovery_alert_draft(), claim_recovery_apology() /
--     finish_recovery_apology() and dismiss_recovery_alert() — each
--     checks the caller is an owner or manager of THAT restaurant.
--   * Owner alert email: a new per-owner opt-out
--     (restaurant_users.email_guest_alerts, default on, like the other
--     two) and a new email_dispatches kind, so it rides the phase F
--     claim-then-send machinery (20260929090000).
--   * The schedule: Vercel's Hobby plan runs a cron at most once a day,
--     so the "about two hours" comes from an hourly pg_cron job (the
--     order-ring shape, 20261012090000) that calls the app only when a
--     visit is due. A daily Vercel cron is the backstop; the 28-hour
--     window below means a deployment without the pg_cron secrets still
--     asks every guest, just later.
--
-- Visit = customer session. A guest's visit is the session they ordered
-- in (guest_visits, A1), or for a guest who didn't re-capture, the
-- session whose order redeemed their welcome code (A2).

-- ---------------------------------------------------------------------
-- Settings and preferences.
-- ---------------------------------------------------------------------

alter table public.restaurant_settings
  add column review_requests_enabled boolean not null default false;

comment on column public.restaurant_settings.review_requests_enabled is
  'Growth Suite A3: the reviews & recovery switch on the Automations hub. Off by default; set_review_requests_enabled() refuses to turn it on without restaurants.google_review_url, and claim_review_requests() skips a restaurant whose link is gone.';

alter table public.restaurant_users
  add column email_guest_alerts boolean not null default true;

comment on column public.restaurant_users.email_guest_alerts is
  'Whether this member (owners only, in practice) gets the unhappy-guest alert email (Growth Suite A3). Changed only through set_my_guest_alert_email().';

create function public.set_my_guest_alert_email(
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
  set email_guest_alerts = coalesce(p_enabled, true)
  where restaurant_id = target_restaurant_id
    and user_id = auth.uid();

  if not found then
    raise exception 'EMAIL_PREFS_NOT_A_MEMBER' using errcode = '42501';
  end if;
end;
$$;

comment on function public.set_my_guest_alert_email(uuid, boolean) is
  'Sets the CALLER''s own unhappy-guest alert email preference for one restaurant. Never another member''s.';

revoke execute on function public.set_my_guest_alert_email(uuid, boolean) from public, anon;
grant execute on function public.set_my_guest_alert_email(uuid, boolean) to authenticated;

-- The phase F recipient list learns the new kind. Same signature, same
-- grants; only the kind list grows.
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
  if p_kind not in ('daily_summary', 'payment_alert', 'guest_alert') then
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
      'guest_recovery_alert'
    )
  );

-- ---------------------------------------------------------------------
-- The log.
-- ---------------------------------------------------------------------

create table public.automation_sends (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  automation text not null,
  guest_id uuid not null,
  -- The visit's order the decision was made on (the latest served one).
  order_id uuid not null,
  -- The visit itself. With automation and guest, the once-only key.
  session_id uuid not null references public.customer_sessions (id) on delete cascade,
  -- How the guest was (or would have been) reached. Null for a skip
  -- that never got as far as a channel.
  channel text,
  status text not null,
  reason text not null,
  -- True only when this message carried the Google review link.
  review_link_included boolean not null default false,
  -- A held review ask goes out once the owner acts, or at this moment.
  hold_until timestamptz,
  released_at timestamptz,
  sent_at timestamptz,
  provider_message_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint automation_sends_automation_valid
    check (automation in ('review_request', 'recovery_apology')),
  constraint automation_sends_channel_valid
    check (channel is null or channel in ('email')),
  constraint automation_sends_status_valid
    check (status in ('pending', 'sent', 'failed', 'skipped', 'held')),
  constraint automation_sends_reason_length
    check (length(reason) between 1 and 60),
  constraint automation_sends_error_length
    check (error is null or length(error) <= 500),
  constraint automation_sends_held_has_deadline
    check (status <> 'held' or hold_until is not null),
  constraint automation_sends_guest_same_restaurant
    foreign key (restaurant_id, guest_id)
    references public.guests (restaurant_id, id) on delete cascade,
  constraint automation_sends_order_same_restaurant
    foreign key (restaurant_id, order_id)
    references public.orders (restaurant_id, id) on delete cascade
);

-- ONE MESSAGE PER GUEST PER VISIT, per automation: the rule, as an index.
create unique index automation_sends_once_per_visit
  on public.automation_sends (automation, guest_id, session_id);

create index automation_sends_restaurant_created_idx
  on public.automation_sends (restaurant_id, created_at desc);

create index automation_sends_held_idx
  on public.automation_sends (hold_until)
  where status = 'held';

comment on table public.automation_sends is
  'Growth Suite A3 (20261205090000): every message an automation sent or decided not to send, with why. One row per (automation, guest, visit) — the unique index is the once-per-visit rule. Owners/managers read; only the definer functions write.';

create trigger trg_automation_sends_set_updated_at
  before update on public.automation_sends
  for each row
  execute function public.set_updated_at();

alter table public.automation_sends enable row level security;

create policy "automation_sends_select_owner_manager"
  on public.automation_sends
  for select
  to authenticated
  using (public.is_restaurant_manager_or_owner(restaurant_id));

-- No INSERT/UPDATE/DELETE policy: the functions below are the only
-- write path.

-- ---------------------------------------------------------------------
-- The owner's alerts.
-- ---------------------------------------------------------------------

create table public.guest_recovery_alerts (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  guest_id uuid not null,
  order_id uuid not null,
  session_id uuid not null references public.customer_sessions (id) on delete cascade,
  -- The held review ask this alert stands in front of.
  review_send_id uuid not null unique references public.automation_sends (id) on delete cascade,
  -- The lowest rating given during the visit, as it was at the sweep.
  rating smallint not null,
  status text not null default 'open',
  apology_draft text,
  draft_source text,
  -- Owner redrafts with AI, counted so the button can't be leaned on.
  draft_count integer not null default 0,
  apology_sent_text text,
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint guest_recovery_alerts_status_valid
    check (status in ('open', 'apology_sent', 'dismissed')),
  constraint guest_recovery_alerts_rating_low
    check (rating between 1 and 2),
  constraint guest_recovery_alerts_draft_source_valid
    check (draft_source is null or draft_source in ('ai', 'template')),
  constraint guest_recovery_alerts_draft_length
    check (apology_draft is null or length(apology_draft) between 1 and 2000),
  constraint guest_recovery_alerts_sent_length
    check (apology_sent_text is null or length(apology_sent_text) between 1 and 2000),
  constraint guest_recovery_alerts_guest_same_restaurant
    foreign key (restaurant_id, guest_id)
    references public.guests (restaurant_id, id) on delete cascade,
  constraint guest_recovery_alerts_order_same_restaurant
    foreign key (restaurant_id, order_id)
    references public.orders (restaurant_id, id) on delete cascade
);

create unique index guest_recovery_alerts_once_per_visit
  on public.guest_recovery_alerts (guest_id, session_id);

create index guest_recovery_alerts_restaurant_created_idx
  on public.guest_recovery_alerts (restaurant_id, created_at desc);

comment on table public.guest_recovery_alerts is
  'Growth Suite A3 (20261205090000): a guest rated their visit 1–2 stars. The owner sees the feedback and a drafted apology, and decides whether anything reaches the guest. Owners/managers read; only the definer functions write.';

create trigger trg_guest_recovery_alerts_set_updated_at
  before update on public.guest_recovery_alerts
  for each row
  execute function public.set_updated_at();

alter table public.guest_recovery_alerts enable row level security;

create policy "guest_recovery_alerts_select_owner_manager"
  on public.guest_recovery_alerts
  for select
  to authenticated
  using (public.is_restaurant_manager_or_owner(restaurant_id));

-- ---------------------------------------------------------------------
-- The switch.
-- ---------------------------------------------------------------------

create function public.set_review_requests_enabled(
  p_restaurant_id uuid,
  p_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not coalesce(public.is_restaurant_manager_or_owner(p_restaurant_id), false) then
    raise exception 'REVIEW_REQUESTS_FORBIDDEN' using errcode = '42501';
  end if;

  -- Never on without somewhere to send people.
  if coalesce(p_enabled, false) and not exists (
    select 1 from public.restaurants r
    where r.id = p_restaurant_id and r.google_review_url is not null
  ) then
    raise exception 'REVIEW_LINK_MISSING' using errcode = '22023';
  end if;

  update public.restaurant_settings
  set review_requests_enabled = coalesce(p_enabled, false)
  where restaurant_id = p_restaurant_id;

  return coalesce(p_enabled, false);
end;
$$;

comment on function public.set_review_requests_enabled(uuid, boolean) is
  'Growth Suite A3: the reviews & recovery switch. Owners/managers of that restaurant only; refuses to turn on without a Google review link.';

revoke execute on function public.set_review_requests_enabled(uuid, boolean) from public, anon;
grant execute on function public.set_review_requests_enabled(uuid, boolean) to authenticated;

-- Clearing the link switches the automation off with it, so "on" can
-- never mean "on, with nowhere to send anyone".
create function public.review_requests_off_without_link()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.google_review_url is null and old.google_review_url is not null then
    update public.restaurant_settings
    set review_requests_enabled = false
    where restaurant_id = new.id
      and review_requests_enabled;
  end if;
  return new;
end;
$$;

revoke execute on function public.review_requests_off_without_link() from public, anon, authenticated;

create trigger trg_restaurants_review_requests_off_without_link
  after update of google_review_url on public.restaurants
  for each row
  execute function public.review_requests_off_without_link();

-- ---------------------------------------------------------------------
-- The sweep.
-- ---------------------------------------------------------------------

-- Visits due a decision: a served order whose 'served' moment is between
-- p_min_age_minutes and p_max_age_minutes ago, at a restaurant with the
-- automation on and a link set, belonging to a known guest, and not yet
-- decided. One row per (guest, visit): the latest served order speaks
-- for it, and the visit's LOWEST rating is its rating — one bad order in
-- a sitting is an unhappy guest.
create function public.review_request_candidates(
  p_min_age_minutes integer default 120,
  p_max_age_minutes integer default 1680
)
returns table (
  restaurant_id uuid,
  guest_id uuid,
  session_id uuid,
  order_id uuid,
  served_at timestamptz,
  min_rating smallint
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  return query
  with served as (
    select
      o.id as s_order_id,
      o.restaurant_id as s_restaurant_id,
      o.customer_session_id as s_session_id,
      (select max(h.created_at)
         from public.order_status_history h
        where h.order_id = o.id and h.status = 'served') as s_served_at
    from public.orders o
    join public.restaurant_settings rs
      on rs.restaurant_id = o.restaurant_id and rs.review_requests_enabled
    join public.restaurants r
      on r.id = o.restaurant_id and r.google_review_url is not null
    where o.status = 'served'
      and o.customer_session_id is not null
      -- Cheap superset: an order served inside the window was last
      -- updated no earlier than its serving.
      and o.updated_at > now() - make_interval(mins => p_max_age_minutes)
  ),
  visits as (
    select
      s.*,
      coalesce(
        gv.guest_id,
        (select grc.guest_id
           from public.guest_reward_codes grc
          where grc.redeemed_order_id = s.s_order_id
          limit 1)
      ) as v_guest_id
    from served s
    left join public.guest_visits gv on gv.session_id = s.s_session_id
    where s.s_served_at is not null
      and s.s_served_at <= now() - make_interval(mins => p_min_age_minutes)
      and s.s_served_at > now() - make_interval(mins => p_max_age_minutes)
  )
  select distinct on (v.v_guest_id, v.s_session_id)
    v.s_restaurant_id,
    v.v_guest_id,
    v.s_session_id,
    v.s_order_id,
    v.s_served_at,
    (select min(f.rating)
       from public.order_feedback f
       join public.orders o2 on o2.id = f.order_id
      where o2.customer_session_id = v.s_session_id
        and o2.restaurant_id = v.s_restaurant_id)::smallint
  from visits v
  where v.v_guest_id is not null
    and not exists (
      select 1 from public.automation_sends a
      where a.automation = 'review_request'
        and a.guest_id = v.v_guest_id
        and a.session_id = v.s_session_id
    )
  order by v.v_guest_id, v.s_session_id, v.s_served_at desc;
end;
$$;

comment on function public.review_request_candidates(integer, integer) is
  'Growth Suite A3: visits due a review-request decision (served 2h–28h ago by default, automation on, link set, known guest, not yet decided). Service role only; read by claim_review_requests() and review_requests_due().';

revoke execute on function public.review_request_candidates(integer, integer) from public, anon, authenticated;
grant execute on function public.review_request_candidates(integer, integer) to service_role;

-- The cheap question the hourly scheduler asks before calling the app.
create function public.review_requests_due()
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
    );
end;
$$;

comment on function public.review_requests_due() is
  'True when some visit is due a review-request decision or a held ask is due release. Lets the scheduler skip calling the app when nothing is waiting.';

revoke execute on function public.review_requests_due() from public, anon, authenticated;
grant execute on function public.review_requests_due() to service_role;

-- Decides, logs and claims. Every due visit gets exactly one
-- automation_sends row, inserted here under the once-per-visit index:
--   no email on file           -> skipped, no_email
--   no email consent           -> skipped, no_email_consent
--   rated 1–2 during the visit -> held, held_pending_owner (+ an owner alert)
--   email not configured       -> skipped, email_not_configured
--   otherwise                  -> pending (the caller sends, then
--                                 records the result)
-- and any held ask whose owner has acted, or whose 48 hours are up, is
-- released to pending. Returns only rows this call claimed: a second
-- overlapping sweep finds the index taken and gets nothing.
create function public.claim_review_requests(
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
end;
$$;

comment on function public.claim_review_requests(boolean, integer) is
  'Growth Suite A3: the review sweep''s one database call. Decides and logs every due visit (once per visit, by unique index), raises owner alerts for 1–2 star visits and holds their ask, releases held asks the owner acted on or that waited 48h, and returns what this call claimed. Service role only.';

revoke execute on function public.claim_review_requests(boolean, integer) from public, anon, authenticated;
grant execute on function public.claim_review_requests(boolean, integer) to service_role;

-- The sweep reports how a claimed send went. Only a pending row moves.
create function public.record_automation_send(
  p_send_id uuid,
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
  update public.automation_sends
  set status = case when p_ok then 'sent' else 'failed' end,
      sent_at = case when p_ok then now() end,
      provider_message_id = case when p_ok then left(p_provider_message_id, 200) end,
      error = case when p_ok then null else left(coalesce(p_error, 'unknown'), 500) end,
      review_link_included = (p_ok and automation = 'review_request')
  where id = p_send_id
    and status = 'pending';
end;
$$;

comment on function public.record_automation_send(uuid, boolean, text, text) is
  'Growth Suite A3: records the outcome of a review ask the sweep claimed. Service role only.';

revoke execute on function public.record_automation_send(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.record_automation_send(uuid, boolean, text, text) to service_role;

-- The sweep stores the first draft (AI, or the hand-written template when
-- the free model didn't answer usably). Only fills an empty draft: an
-- owner's edit is never overwritten by a late sweep.
create function public.set_recovery_alert_draft(
  p_alert_id uuid,
  p_draft text,
  p_source text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_source not in ('ai', 'template') then
    raise exception 'RECOVERY_DRAFT_SOURCE' using errcode = '22023';
  end if;
  update public.guest_recovery_alerts
  set apology_draft = left(p_draft, 2000),
      draft_source = p_source
  where id = p_alert_id
    and apology_draft is null
    and length(coalesce(p_draft, '')) > 0;
end;
$$;

comment on function public.set_recovery_alert_draft(uuid, text, text) is
  'Growth Suite A3: the sweep''s first apology draft for an alert. Never overwrites one already there. Service role only.';

revoke execute on function public.set_recovery_alert_draft(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_recovery_alert_draft(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------
-- The owner's side. Each finds the alert, then checks the CALLER is an
-- owner or manager of the alert's own restaurant — there is no
-- restaurant id to aim elsewhere.
-- ---------------------------------------------------------------------

-- Redrafts allowed per alert: enough to try a few, not a free-model tap.
create function public.save_recovery_alert_draft(
  p_alert_id uuid,
  p_draft text,
  p_source text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_alert public.guest_recovery_alerts%rowtype;
begin
  select * into v_alert
  from public.guest_recovery_alerts
  where id = p_alert_id
  for update;

  if v_alert.id is null
     or not coalesce(public.is_restaurant_manager_or_owner(v_alert.restaurant_id), false) then
    raise exception 'RECOVERY_ALERT_NOT_FOUND' using errcode = '42501';
  end if;
  if v_alert.status <> 'open' then
    raise exception 'RECOVERY_ALERT_CLOSED' using errcode = '22023';
  end if;
  if p_source not in ('ai', 'template') then
    raise exception 'RECOVERY_DRAFT_SOURCE' using errcode = '22023';
  end if;
  if length(coalesce(btrim(p_draft), '')) = 0 or length(p_draft) > 2000 then
    raise exception 'RECOVERY_DRAFT_LENGTH' using errcode = '22023';
  end if;
  if p_source = 'ai' and v_alert.draft_count >= 5 then
    raise exception 'RECOVERY_DRAFT_LIMIT' using errcode = '22023';
  end if;

  update public.guest_recovery_alerts
  set apology_draft = p_draft,
      draft_source = p_source,
      draft_count = draft_count + case when p_source = 'ai' then 1 else 0 end
  where id = p_alert_id;
end;
$$;

comment on function public.save_recovery_alert_draft(uuid, text, text) is
  'Growth Suite A3: an owner/manager saves a redrafted apology on an open alert. AI redrafts are capped at 5 per alert.';

revoke execute on function public.save_recovery_alert_draft(uuid, text, text) from public, anon;
grant execute on function public.save_recovery_alert_draft(uuid, text, text) to authenticated;

-- The owner presses Send. Claims the visit's one apology message (a
-- failed earlier attempt may be retried; a sent one never repeats) and
-- returns where it goes. When the visit's review ask is still held and
-- the automation is still on with a link, the ask rides along in this
-- same email — so the guest hears from the restaurant once, and is
-- still asked, as every guest is.
create function public.claim_recovery_apology(
  p_alert_id uuid,
  p_message text
)
returns table (
  send_id uuid,
  guest_email text,
  guest_name text,
  restaurant_name text,
  review_url text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_alert public.guest_recovery_alerts%rowtype;
  v_guest public.guests%rowtype;
  v_review public.automation_sends%rowtype;
  v_send_id uuid;
  v_review_url text;
begin
  select * into v_alert
  from public.guest_recovery_alerts
  where id = p_alert_id
  for update;

  if v_alert.id is null
     or not coalesce(public.is_restaurant_manager_or_owner(v_alert.restaurant_id), false) then
    raise exception 'RECOVERY_ALERT_NOT_FOUND' using errcode = '42501';
  end if;
  if v_alert.status <> 'open' then
    raise exception 'RECOVERY_ALERT_CLOSED' using errcode = '22023';
  end if;
  if length(coalesce(btrim(p_message), '')) = 0 or length(p_message) > 2000 then
    raise exception 'RECOVERY_DRAFT_LENGTH' using errcode = '22023';
  end if;

  select * into v_guest from public.guests where id = v_alert.guest_id;
  if v_guest.email is null or v_guest.email_consent_at is null then
    raise exception 'RECOVERY_NO_CONSENT' using errcode = '22023';
  end if;

  insert into public.automation_sends (
    restaurant_id, automation, guest_id, order_id, session_id,
    channel, status, reason
  ) values (
    v_alert.restaurant_id, 'recovery_apology', v_alert.guest_id,
    v_alert.order_id, v_alert.session_id, 'email', 'pending', 'owner_sent'
  )
  on conflict (automation, guest_id, session_id) do update
    set status = 'pending', error = null
    where public.automation_sends.status = 'failed'
  returning id into v_send_id;

  if v_send_id is null then
    raise exception 'RECOVERY_ALREADY_SENT' using errcode = '22023';
  end if;

  select * into v_review from public.automation_sends where id = v_alert.review_send_id;
  if v_review.status = 'held' then
    select r.google_review_url into v_review_url
    from public.restaurants r
    join public.restaurant_settings rs on rs.restaurant_id = r.id
    where r.id = v_alert.restaurant_id and rs.review_requests_enabled;
  end if;

  update public.guest_recovery_alerts
  set apology_sent_text = p_message
  where id = v_alert.id;

  return query
  select v_send_id, v_guest.email, v_guest.name, r.name, v_review_url
  from public.restaurants r
  where r.id = v_alert.restaurant_id;
end;
$$;

comment on function public.claim_recovery_apology(uuid, text) is
  'Growth Suite A3: an owner/manager sends the apology for an open alert. Once per visit (a failed attempt may be retried); refuses a guest without email consent. Returns the review link when the held ask rides along.';

revoke execute on function public.claim_recovery_apology(uuid, text) from public, anon;
grant execute on function public.claim_recovery_apology(uuid, text) to authenticated;

-- How the owner's apology went. On success the alert closes and, when
-- the review link went in that email, the held ask is logged as sent —
-- never sent a second time on its own.
create function public.finish_recovery_apology(
  p_send_id uuid,
  p_ok boolean,
  p_review_link_included boolean,
  p_provider_message_id text,
  p_error text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_send public.automation_sends%rowtype;
begin
  select * into v_send
  from public.automation_sends
  where id = p_send_id
    and automation = 'recovery_apology'
  for update;

  if v_send.id is null
     or not coalesce(public.is_restaurant_manager_or_owner(v_send.restaurant_id), false) then
    raise exception 'RECOVERY_ALERT_NOT_FOUND' using errcode = '42501';
  end if;
  if v_send.status <> 'pending' then
    return;
  end if;

  update public.automation_sends
  set status = case when p_ok then 'sent' else 'failed' end,
      sent_at = case when p_ok then now() end,
      provider_message_id = case when p_ok then left(p_provider_message_id, 200) end,
      error = case when p_ok then null else left(coalesce(p_error, 'unknown'), 500) end,
      review_link_included = coalesce(p_ok and p_review_link_included, false)
  where id = v_send.id;

  if p_ok then
    update public.guest_recovery_alerts
    set status = 'apology_sent', resolved_at = now(), resolved_by = auth.uid()
    where guest_id = v_send.guest_id
      and session_id = v_send.session_id
      and status = 'open';

    if coalesce(p_review_link_included, false) then
      update public.automation_sends s
      set status = 'sent',
          reason = 'included_in_apology',
          sent_at = now(),
          review_link_included = true
      from public.guest_recovery_alerts a
      where a.guest_id = v_send.guest_id
        and a.session_id = v_send.session_id
        and s.id = a.review_send_id
        and s.status = 'held';
    else
      -- No link went with it: the ask is released to go on its own.
      update public.automation_sends s
      set released_at = now()
      from public.guest_recovery_alerts a
      where a.guest_id = v_send.guest_id
        and a.session_id = v_send.session_id
        and s.id = a.review_send_id
        and s.status = 'held';
    end if;
  end if;
end;
$$;

comment on function public.finish_recovery_apology(uuid, boolean, boolean, text, text) is
  'Growth Suite A3: records the outcome of an owner''s apology email; on success closes the alert and settles the held review ask (sent with the apology, or released).';

revoke execute on function public.finish_recovery_apology(uuid, boolean, boolean, text, text) from public, anon;
grant execute on function public.finish_recovery_apology(uuid, boolean, boolean, text, text) to authenticated;

-- The owner decides no apology is needed. The guest's held review ask is
-- released, and goes out on the next sweep like anyone else's.
create function public.dismiss_recovery_alert(p_alert_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_alert public.guest_recovery_alerts%rowtype;
begin
  select * into v_alert
  from public.guest_recovery_alerts
  where id = p_alert_id
  for update;

  if v_alert.id is null
     or not coalesce(public.is_restaurant_manager_or_owner(v_alert.restaurant_id), false) then
    raise exception 'RECOVERY_ALERT_NOT_FOUND' using errcode = '42501';
  end if;
  if v_alert.status <> 'open' then
    raise exception 'RECOVERY_ALERT_CLOSED' using errcode = '22023';
  end if;

  update public.guest_recovery_alerts
  set status = 'dismissed', resolved_at = now(), resolved_by = auth.uid()
  where id = v_alert.id;

  update public.automation_sends
  set released_at = now()
  where id = v_alert.review_send_id
    and status = 'held';
end;
$$;

comment on function public.dismiss_recovery_alert(uuid) is
  'Growth Suite A3: an owner/manager closes an alert without an apology; the held review ask is released to the next sweep.';

revoke execute on function public.dismiss_recovery_alert(uuid) from public, anon;
grant execute on function public.dismiss_recovery_alert(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- The schedule: hourly, and only when something is due. Inert until the
-- Vault holds 'review_requests_url' and 'review_requests_secret' (the
-- same setup as the order ring; docs/review-requests.md). Skipped where
-- pg_cron or pg_net aren't available (the PGlite test harness).
-- ---------------------------------------------------------------------

do $outer$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'review requests: pg_cron or pg_net not available here; scheduler skipped';
    return;
  end if;

  create extension if not exists pg_cron with schema pg_catalog;
  create extension if not exists pg_net with schema extensions;

  perform cron.schedule('review-requests', '17 * * * *', $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'review_requests_url' limit 1),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'review_requests_secret' limit 1)
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 55000
    )
    where exists (select 1 from vault.decrypted_secrets where name = 'review_requests_url')
      and exists (select 1 from vault.decrypted_secrets where name = 'review_requests_secret')
      and public.review_requests_due();
  $job$);
end;
$outer$;
