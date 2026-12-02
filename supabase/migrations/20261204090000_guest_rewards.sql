-- Growth Suite, Batch 1 (A2): the welcome reward and loyalty points.
--
-- A1 (20261203090000) made a promise on the capture card: "a free
-- appetizer on your next visit", saved against the guest's phone
-- number. This migration keeps it, in the two halves a promise like
-- that needs:
--
--   * A CODE the guest brings back. Issued by issue_welcome_reward()
--     the moment a capture lands, shown on screen (and emailed when
--     the guest ticked the email box and Resend is configured — the
--     sending itself is application code; the database's part is that
--     issuance happens exactly once per guest at a time). The code is
--     10 characters from a 30-symbol alphabet, minted from
--     gen_random_uuid() bytes —
--     unguessable, and the thing a diner types is the whole credential,
--     so apply_reward_code() also asks for the phone number the code
--     was issued to and throttles attempts per session (the Batch 8
--     pattern) before it believes either.
--   * POINTS that make the Guest Book's points column move: one
--     guest_point_events row per served order, written inside
--     transition_order_status() — the one path every order reaches
--     'served' through, ticket groups included, since
--     recompute_order_status_from_groups() funnels through it.
--
-- THE REWARD RIDES THE ORDER PATH, NEVER AROUND IT. Applying a code
-- stores its id on the caller's cart (the set_cart_pickup() shape from
-- 20261022090000) and submit_order() does the rest under the cart lock:
-- re-validates the code, prices the reward line itself (one unit of
-- the eligible dish, or up to the owner's cap), writes the code onto
-- the order line so the kitchen ticket can show it, and burns the code
-- in the same transaction that creates the order. An abandoned cart
-- burns nothing, because nothing here burns outside submit_order().
-- A shared table-group order does not redeem: the code belongs to one
-- guest's own cart, and submit_table_group_order() never looks at it.
--
-- THE OFFER IS SNAPSHOTTED AT ISSUANCE. What the guest was promised —
-- the dish's name, the category's name, the cap — is copied onto the
-- code row. The owner changing the settings afterwards changes the
-- NEXT code, never one already in a guest's pocket.
--
-- Reads of codes are owner/manager only, like guests: a code is worth
-- a free dish, and its row names the guest who holds it. Points events
-- are a ledger with the same read rule and no client writes at all.

-- ---------------------------------------------------------------------
-- Settings: what the reward is, and whether it runs at all.
-- ---------------------------------------------------------------------

alter table public.restaurant_settings
  add column guest_rewards_enabled boolean not null default true,
  add column welcome_reward_kind text not null default 'dish',
  add column welcome_reward_menu_item_id uuid
    references public.menu_items (id) on delete set null,
  add column welcome_reward_category_id uuid
    references public.categories (id) on delete set null,
  add column welcome_reward_cap_amount numeric(10, 2),
  add column loyalty_points_per_dollar numeric(6, 2) not null default 1;

alter table public.restaurant_settings
  add constraint restaurant_settings_welcome_reward_kind_valid
    check (welcome_reward_kind in ('dish', 'category_cap')),
  add constraint restaurant_settings_welcome_reward_cap_positive
    check (welcome_reward_cap_amount is null or welcome_reward_cap_amount > 0),
  add constraint restaurant_settings_loyalty_rate_sane
    check (loyalty_points_per_dollar >= 0 and loyalty_points_per_dollar <= 100);

comment on column public.restaurant_settings.guest_rewards_enabled is
  'Growth Suite A2: the welcome-reward & points switch on the Automations hub. Enforced inside issue_welcome_reward(), apply_reward_code(), submit_order() and the points half of transition_order_status() — not just hidden in the UI.';
comment on column public.restaurant_settings.welcome_reward_kind is
  'Growth Suite A2: ''dish'' = the free dish is welcome_reward_menu_item_id; ''category_cap'' = any dish in welcome_reward_category_id, free up to welcome_reward_cap_amount.';
comment on column public.restaurant_settings.loyalty_points_per_dollar is
  'Growth Suite A2: points credited per whole dollar of a served order''s total. 0 turns points off without touching the reward. Fractional rates floor per order.';

-- ---------------------------------------------------------------------
-- The codes.
-- ---------------------------------------------------------------------

create table public.guest_reward_codes (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  guest_id uuid not null,
  -- 10 characters from a 30-symbol alphabet (no 0, 1, I, L, O or U):
  -- read aloud over a
  -- counter without ambiguity, and ~49 bits of entropy behind the
  -- per-session attempt throttle in apply_reward_code().
  code text not null,
  status text not null default 'issued',
  -- The offer as made, snapshotted at issuance (see the header).
  reward_kind text not null,
  reward_menu_item_id uuid,
  reward_item_name text,
  reward_category_id uuid,
  reward_category_name text,
  reward_cap_amount numeric(10, 2),
  reward_label text not null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  redeemed_order_id uuid references public.orders (id) on delete set null,
  redeemed_at timestamptz,
  created_at timestamptz not null default now(),

  constraint guest_reward_codes_guest_same_restaurant
    foreign key (restaurant_id, guest_id)
    references public.guests (restaurant_id, id)
    on delete cascade,
  constraint guest_reward_codes_status_valid
    check (status in ('issued', 'redeemed', 'expired')),
  constraint guest_reward_codes_kind_valid
    check (reward_kind in ('dish', 'category_cap')),
  constraint guest_reward_codes_code_shape
    check (code ~ '^[A-HJKMNP-TV-Z2-9]{10}$'),
  constraint guest_reward_codes_cap_positive
    check (reward_cap_amount is null or reward_cap_amount > 0),
  constraint guest_reward_codes_expiry_after_issue
    check (expires_at > issued_at),
  constraint guest_reward_codes_restaurant_id_unique
    unique (restaurant_id, id)
);

-- A code is typed by a stranger: it must never collide, anywhere.
create unique index guest_reward_codes_code_unique
  on public.guest_reward_codes (code);

-- One live code per guest. A second issuance while one is live returns
-- the live one (issue_welcome_reward()); this index is what makes that
-- true under a race between two sittings of the same guest.
create unique index guest_reward_codes_one_live_per_guest
  on public.guest_reward_codes (guest_id)
  where status = 'issued';

create index guest_reward_codes_restaurant_issued_idx
  on public.guest_reward_codes (restaurant_id, issued_at desc);

comment on table public.guest_reward_codes is
  'Growth Suite A2 (20261204090000): welcome-reward codes, one live per guest. Written only by issue_welcome_reward() (issuance), apply-side expiry sweeps, and submit_order() (the burn). Readable only by the restaurant''s owners and managers.';

alter table public.guest_reward_codes enable row level security;

create policy "guest_reward_codes_select_owner_manager"
  on public.guest_reward_codes
  for select
  to authenticated
  using (public.is_restaurant_manager_or_owner(restaurant_id));

-- No INSERT/UPDATE/DELETE policy: the functions below are the only
-- write paths.

-- Attempts at applying a code, for the throttle. Internal: no policies,
-- read and written only inside apply_reward_code().
create table public.guest_reward_attempts (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  session_id uuid not null references public.customer_sessions (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index guest_reward_attempts_session_created_idx
  on public.guest_reward_attempts (session_id, created_at desc);

comment on table public.guest_reward_attempts is
  'Growth Suite A2 (20261204090000): one row per apply_reward_code() call, backing its per-session throttle (Batch 8 pattern: per session, never per IP). No policies: an internal ledger for the function.';

alter table public.guest_reward_attempts enable row level security;

-- Points, one row per order that earned them. The unique order_id is
-- the idempotency: an order reaches 'served' once, but if a future
-- caller ever re-runs the crediting, the ledger refuses a second row
-- and the counter is only moved when a row actually lands.
create table public.guest_point_events (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  guest_id uuid not null,
  order_id uuid not null unique references public.orders (id) on delete cascade,
  points integer not null,
  created_at timestamptz not null default now(),

  constraint guest_point_events_guest_same_restaurant
    foreign key (restaurant_id, guest_id)
    references public.guests (restaurant_id, id)
    on delete cascade,
  constraint guest_point_events_points_positive check (points > 0)
);

create index guest_point_events_restaurant_created_idx
  on public.guest_point_events (restaurant_id, created_at desc);

comment on table public.guest_point_events is
  'Growth Suite A2 (20261204090000): loyalty points credited when an order is served, one row per order, written only inside transition_order_status(). guests.points is the running total of these rows.';

alter table public.guest_point_events enable row level security;

create policy "guest_point_events_select_owner_manager"
  on public.guest_point_events
  for select
  to authenticated
  using (public.is_restaurant_manager_or_owner(restaurant_id));

-- The code a cart is carrying, the set_cart_pickup() shape: chosen by
-- the diner, stored on their own cart, read authoritatively by
-- submit_order(). Cleared by submit_order() when the code burns.
alter table public.carts
  add column reward_code_id uuid
    references public.guest_reward_codes (id) on delete set null;

comment on column public.carts.reward_code_id is
  'Growth Suite A2: the welcome-reward code this cart will redeem, set by apply_reward_code() after it validates code + phone. submit_order() re-validates under the cart lock and burns the code in its own transaction.';

-- Which line the reward paid for, in the code's own text: order lines
-- are snapshots, and the kitchen ticket shows the code long after the
-- code row could have been cleaned up.
alter table public.order_items
  add column reward_code text;

comment on column public.order_items.reward_code is
  'Growth Suite A2: the welcome-reward code that made (part of) this line free, snapshotted by submit_order(); null on every ordinary line. Shown on the kitchen ticket and the bill.';

-- ---------------------------------------------------------------------
-- Issuance.
-- ---------------------------------------------------------------------

create function public.issue_welcome_reward()
returns table (
  code text,
  expires_at timestamptz,
  reward_label text,
  guest_email text,
  email_consent boolean,
  restaurant_name text,
  freshly_issued boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.customer_sessions%rowtype;
  v_guest public.guests%rowtype;
  v_settings public.restaurant_settings%rowtype;
  v_existing public.guest_reward_codes%rowtype;
  v_item public.menu_items%rowtype;
  v_category public.categories%rowtype;
  v_label text;
  v_code text;
  v_row public.guest_reward_codes%rowtype;
  v_attempt integer;
  v_hex text;
  v_byte_pos integer;
  v_byte integer;
begin
  -- The caller's own sitting, then the guest that sitting captured —
  -- the same derivation capture_guest() wrote with. No session or no
  -- capture means there is nobody to issue to.
  select * into v_session
  from public.customer_sessions cs
  where cs.user_id = auth.uid()
    and cs.status = 'active'
    and cs.expires_at > now()
  limit 1;
  if not found then
    return;
  end if;

  select g.* into v_guest
  from public.guest_visits gv
  join public.guests g on g.id = gv.guest_id
  where gv.session_id = v_session.id;
  if not found then
    return;
  end if;

  select * into v_settings
  from public.restaurant_settings rs
  where rs.restaurant_id = v_session.restaurant_id;
  if not found or not v_settings.guest_rewards_enabled then
    return;
  end if;

  -- A code that quietly died of old age stops being "live" here, so
  -- the guest can be issued a fresh one on a later capture.
  update public.guest_reward_codes grc
  set status = 'expired'
  where grc.guest_id = v_guest.id
    and grc.status = 'issued'
    and grc.expires_at <= now();

  -- One live code per guest: a re-capture hands back the same code,
  -- it does not mint a second one (and the email only ever follows a
  -- fresh issuance — freshly_issued is how the caller knows).
  select * into v_existing
  from public.guest_reward_codes grc
  where grc.guest_id = v_guest.id
    and grc.status = 'issued'
    and grc.expires_at > now();
  if found then
    return query select
      v_existing.code, v_existing.expires_at, v_existing.reward_label,
      v_guest.email, v_guest.email_consent_at is not null,
      (select r.name from public.restaurants r where r.id = v_session.restaurant_id),
      false;
    return;
  end if;

  -- The offer must be configured before it can be promised: a dish the
  -- restaurant still serves, or a category with a cap. Anything less
  -- and issuance stays silent — the hub card is where "needs setup"
  -- belongs, not a code for a dish that doesn't exist.
  if v_settings.welcome_reward_kind = 'dish' then
    if v_settings.welcome_reward_menu_item_id is null then
      return;
    end if;
    select * into v_item
    from public.menu_items mi
    where mi.id = v_settings.welcome_reward_menu_item_id
      and mi.restaurant_id = v_session.restaurant_id
      and mi.is_available;
    if not found then
      return;
    end if;
    v_label := 'Free ' || v_item.name;
  else
    if v_settings.welcome_reward_category_id is null
      or v_settings.welcome_reward_cap_amount is null then
      return;
    end if;
    select * into v_category
    from public.categories c
    where c.id = v_settings.welcome_reward_category_id
      and c.restaurant_id = v_session.restaurant_id
      and c.is_active;
    if not found then
      return;
    end if;
    v_label := 'Up to $' || trim(to_char(v_settings.welcome_reward_cap_amount, 'FM999999990.00'))
      || ' off a dish from ' || v_category.name;
  end if;

  -- Mint and insert, retrying on the (astronomically unlikely) code
  -- collision, and resolving a lost issuance race by returning the
  -- winner's code rather than erroring in the diner's face. The bytes
  -- come from gen_random_uuid() (pg_strong_random), never
  -- gen_random_bytes(): pgcrypto is not available to the PGlite test
  -- harness — the staff-invitations rule (20260926090000). The
  -- alphabet has 30 symbols (Crockford's letters minus I, L, O, U,
  -- plus digits 2-9); bytes at 240 or above are skipped so byte mod
  -- 30 is uniform (240 = 8 x 30) and every symbol is equally likely.
  for v_attempt in 1..5 loop
    v_hex := replace(gen_random_uuid()::text, '-', '')
          || replace(gen_random_uuid()::text, '-', '');
    v_code := '';
    v_byte_pos := 0;
    while length(v_code) < 10 loop
      v_byte := ('x' || substr(v_hex, v_byte_pos * 2 + 1, 2))::bit(8)::int;
      v_byte_pos := v_byte_pos + 1;
      if v_byte < 240 then
        v_code := v_code || substr(
          'ABCDEFGHJKMNPQRSTVWXYZ23456789', 1 + (v_byte % 30), 1);
      end if;
    end loop;

    begin
      insert into public.guest_reward_codes (
        restaurant_id, guest_id, code, reward_kind,
        reward_menu_item_id, reward_item_name,
        reward_category_id, reward_category_name,
        reward_cap_amount, reward_label, expires_at
      ) values (
        v_session.restaurant_id, v_guest.id, v_code, v_settings.welcome_reward_kind,
        case when v_settings.welcome_reward_kind = 'dish' then v_item.id end,
        case when v_settings.welcome_reward_kind = 'dish' then v_item.name end,
        case when v_settings.welcome_reward_kind = 'category_cap' then v_category.id end,
        case when v_settings.welcome_reward_kind = 'category_cap' then v_category.name end,
        case when v_settings.welcome_reward_kind = 'category_cap' then v_settings.welcome_reward_cap_amount end,
        v_label, now() + interval '14 days'
      )
      returning * into v_row;
    exception when unique_violation then
      -- Either the code text collided (loop and mint another) or a
      -- concurrent sitting of this same guest won the one-live-code
      -- index (return theirs).
      select * into v_existing
      from public.guest_reward_codes grc
      where grc.guest_id = v_guest.id
        and grc.status = 'issued'
        and grc.expires_at > now();
      if found then
        return query select
          v_existing.code, v_existing.expires_at, v_existing.reward_label,
          v_guest.email, v_guest.email_consent_at is not null,
          (select r.name from public.restaurants r where r.id = v_session.restaurant_id),
          false;
        return;
      end if;
      continue;
    end;

    return query select
      v_row.code, v_row.expires_at, v_row.reward_label,
      v_guest.email, v_guest.email_consent_at is not null,
      (select r.name from public.restaurants r where r.id = v_session.restaurant_id),
      true;
    return;
  end loop;

  return;
end;
$$;

revoke execute on function public.issue_welcome_reward() from public, anon;
grant execute on function public.issue_welcome_reward() to authenticated, service_role;

-- Records one redemption attempt for the caller's session and returns
-- how many attempts that session has made in the last 5 minutes. The
-- Batch 8 shape (20260826090000): a soft throttle signal the caller
-- checks before the guarded operation — the attempt has to be written
-- by a call that cannot raise, because a refusal inside
-- apply_reward_code() would roll the attempt back with it and the cap
-- would never accumulate. Deliberately generous (10 per 5 minutes per
-- sitting): it exists to make online guessing pointless, not to catch
-- a guest retyping their own code.
create function public.note_reward_code_attempt()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.customer_sessions%rowtype;
  v_recent integer;
begin
  select * into v_session
  from public.customer_sessions cs
  where cs.user_id = auth.uid()
    and cs.status = 'active'
    and cs.expires_at > now()
  limit 1;
  if not found then
    raise exception 'REWARD_NO_SESSION';
  end if;

  insert into public.guest_reward_attempts (restaurant_id, session_id)
  values (v_session.restaurant_id, v_session.id);

  select count(*) into v_recent
  from public.guest_reward_attempts a
  where a.session_id = v_session.id
    and a.created_at > now() - interval '5 minutes';
  return v_recent;
end;
$$;

revoke execute on function public.note_reward_code_attempt() from public, anon;
grant execute on function public.note_reward_code_attempt() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Redemption: attach a code to the caller's cart.
-- ---------------------------------------------------------------------

create function public.apply_reward_code(
  p_code text,
  p_phone_e164 text
)
returns table (
  code text,
  reward_label text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.customer_sessions%rowtype;
  v_recent integer;
  v_enabled boolean;
  v_guest public.guests%rowtype;
  v_code public.guest_reward_codes%rowtype;
  v_cart_id uuid;
begin
  select * into v_session
  from public.customer_sessions cs
  where cs.user_id = auth.uid()
    and cs.status = 'active'
    and cs.expires_at > now()
  limit 1;
  if not found then
    raise exception 'REWARD_NO_SESSION';
  end if;

  -- Batch 8 pattern: a code is a credential, so guessing is throttled
  -- per session (never per IP — a table shares one network). The
  -- attempts themselves are recorded by note_reward_code_attempt(),
  -- which the caller runs first: a refusal raised here would roll its
  -- own attempt row back with it, so the ledger has to be written by a
  -- call that cannot fail. This check is the backstop for a caller
  -- that noted and kept going anyway.
  select count(*) into v_recent
  from public.guest_reward_attempts a
  where a.session_id = v_session.id
    and a.created_at > now() - interval '5 minutes';
  if v_recent > 10 then
    raise exception 'REWARD_TOO_MANY_ATTEMPTS';
  end if;

  select rs.guest_rewards_enabled into v_enabled
  from public.restaurant_settings rs
  where rs.restaurant_id = v_session.restaurant_id;
  if not coalesce(v_enabled, false) then
    raise exception 'REWARD_DISABLED';
  end if;

  -- The phone identifies the guest; the code proves the offer. A wrong
  -- phone and an unknown code get the same answer, so neither can be
  -- used to probe for the other.
  select * into v_guest
  from public.guests g
  where g.restaurant_id = v_session.restaurant_id
    and g.phone_e164 = p_phone_e164;
  if not found then
    raise exception 'REWARD_NOT_FOUND';
  end if;

  select * into v_code
  from public.guest_reward_codes grc
  where grc.guest_id = v_guest.id
    and grc.code = upper(btrim(p_code));
  if not found then
    raise exception 'REWARD_NOT_FOUND';
  end if;

  if v_code.status = 'redeemed' then
    raise exception 'REWARD_ALREADY_USED';
  end if;
  if v_code.status = 'expired' or v_code.expires_at <= now() then
    -- Expiry is enforced from expires_at everywhere the code is read;
    -- the stored status is swept to 'expired' at the guest's next
    -- issuance (issue_welcome_reward). No update here: a raise would
    -- roll it back anyway.
    raise exception 'REWARD_EXPIRED';
  end if;

  -- Attach to the caller's own cart, creating it the way the cart
  -- actions do when a first line would. Applying a different code
  -- replaces the one already attached: one cart, one reward.
  insert into public.carts (customer_session_id, restaurant_id)
  values (v_session.id, v_session.restaurant_id)
  on conflict (customer_session_id) do nothing
  returning id into v_cart_id;
  if v_cart_id is null then
    select c.id into v_cart_id
    from public.carts c
    where c.customer_session_id = v_session.id;
  end if;

  update public.carts
  set reward_code_id = v_code.id
  where id = v_cart_id;

  return query select v_code.code, v_code.reward_label, v_code.expires_at;
end;
$$;

revoke execute on function public.apply_reward_code(text, text) from public, anon;
grant execute on function public.apply_reward_code(text, text) to authenticated, service_role;

create function public.remove_reward_code()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session_id uuid;
begin
  select cs.id into v_session_id
  from public.customer_sessions cs
  where cs.user_id = auth.uid()
    and cs.status = 'active'
    and cs.expires_at > now()
  limit 1;
  if v_session_id is null then
    raise exception 'REWARD_NO_SESSION';
  end if;

  update public.carts
  set reward_code_id = null
  where customer_session_id = v_session_id;
end;
$$;

revoke execute on function public.remove_reward_code() from public, anon;
grant execute on function public.remove_reward_code() to authenticated, service_role;

-- What the diner's pages may know about their own standing: the points
-- they hold, the live code waiting for them, and the code riding on
-- their cart right now. Resolved from the caller's own session only —
-- a guest's balance is never another diner's business, and owners read
-- the tables directly under RLS instead.
create function public.guest_reward_state()
returns table (
  points integer,
  code text,
  code_expires_at timestamptz,
  code_reward_label text,
  attached_code text,
  attached_reward_label text,
  attached_reward_kind text,
  attached_menu_item_id uuid,
  attached_category_id uuid,
  attached_cap_amount numeric
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.customer_sessions%rowtype;
  v_guest public.guests%rowtype;
  v_live public.guest_reward_codes%rowtype;
  v_attached public.guest_reward_codes%rowtype;
begin
  select * into v_session
  from public.customer_sessions cs
  where cs.user_id = auth.uid()
    and cs.status = 'active'
    and cs.expires_at > now()
  limit 1;
  if not found then
    return;
  end if;

  select g.* into v_guest
  from public.guest_visits gv
  join public.guests g on g.id = gv.guest_id
  where gv.session_id = v_session.id;

  if v_guest.id is not null then
    select * into v_live
    from public.guest_reward_codes grc
    where grc.guest_id = v_guest.id
      and grc.status = 'issued'
      and grc.expires_at > now();
  end if;

  select grc.* into v_attached
  from public.carts c
  join public.guest_reward_codes grc on grc.id = c.reward_code_id
  where c.customer_session_id = v_session.id;

  return query select
    v_guest.points,
    v_live.code, v_live.expires_at, v_live.reward_label,
    v_attached.code, v_attached.reward_label,
    v_attached.reward_kind, v_attached.reward_menu_item_id,
    v_attached.reward_category_id, v_attached.reward_cap_amount;
end;
$$;

revoke execute on function public.guest_reward_state() from public, anon;
grant execute on function public.guest_reward_state() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- submit_order: the reward goes through, not around.
--
-- Recreated verbatim from 20260905180000_per_line_spice_and_notes.sql
-- with exactly these changes:
--   * after the cart lock and the emptiness check, a code attached to
--     the cart is locked and re-validated (status, expiry, restaurant,
--     the restaurant's rewards switch);
--   * pass 1 also remembers the priciest eligible unit (the reward
--     dish, or any dish in the reward category);
--   * between the passes, that unit — or the cap, if smaller — comes
--     off the subtotal, before tax and service charge;
--   * pass 2 writes the discounted line total and the code itself onto
--     the reward's order line;
--   * after the order exists, the code burns and the cart lets go of
--     it, in this same transaction.
-- The cart lock, both idempotency checks, the two-pass pricing and the
-- unique_violation catch are untouched.
-- ---------------------------------------------------------------------

create or replace function public.submit_order(
  p_idempotency_key text,
  p_customer_note text default null
)
returns public.orders
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_session public.customer_sessions%rowtype;
  v_restaurant public.restaurants%rowtype;
  v_settings public.restaurant_settings%rowtype;
  v_cart public.carts%rowtype;
  v_existing_order public.orders%rowtype;
  v_order public.orders%rowtype;
  v_order_number bigint;
  v_subtotal numeric(10, 2) := 0;
  v_tax numeric(10, 2);
  v_service_charge numeric(10, 2);
  v_note text := p_customer_note;

  v_cart_item record;
  v_menu_item record;
  v_category_active boolean;
  v_group record;
  v_selected_count integer;
  v_effective_min integer;
  v_line_modifier_total numeric(10, 2);
  v_line_total numeric(10, 2);
  v_order_item_id uuid;
  v_modifier record;

  v_reward public.guest_reward_codes%rowtype;
  v_reward_discount numeric(10, 2) := 0;
  v_reward_line_id uuid;
  v_best_unit numeric(10, 2);
  v_unit numeric(10, 2);
  v_eligible boolean;
begin
  if v_user_id is null then
    raise exception 'ORDER_NO_SESSION: sign-in required' using errcode = '28000';
  end if;

  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'ORDER_INVALID_INPUT: an idempotency key is required';
  end if;
  if length(p_idempotency_key) > 100 then
    raise exception 'ORDER_INVALID_INPUT: idempotency key is too long';
  end if;
  if v_note is not null and length(v_note) > 500 then
    raise exception 'ORDER_INVALID_INPUT: customer note is too long (500 characters max)';
  end if;

  select *
  into v_session
  from public.customer_sessions
  where user_id = v_user_id
    and status = 'active'
    and expires_at > now()
  limit 1;

  if not found then
    raise exception 'ORDER_NO_SESSION: your session has expired — scan the table''s QR code again';
  end if;

  -- Fast path: an unlocked pre-check so a genuine sequential retry (by
  -- far the common case) never has to wait on a lock at all. A racing
  -- concurrent retry that slips past this is still caught below, after
  -- the cart lock is acquired.
  select *
  into v_existing_order
  from public.orders
  where customer_session_id = v_session.id
    and idempotency_key = p_idempotency_key;

  if found then
    return v_existing_order;
  end if;

  select * into v_restaurant from public.restaurants where id = v_session.restaurant_id;
  if not found or not v_restaurant.is_active then
    raise exception 'ORDER_RESTAURANT_UNAVAILABLE: this restaurant is not currently accepting orders';
  end if;

  select * into v_settings from public.restaurant_settings where restaurant_id = v_restaurant.id;
  if not found or not v_settings.accepting_orders then
    raise exception 'ORDER_RESTAURANT_UNAVAILABLE: this restaurant is not currently accepting orders';
  end if;

  if v_note is not null and not v_settings.allow_customer_notes then
    v_note := null;
  end if;

  -- Row lock: the actual mechanism behind "two concurrent submissions for
  -- the same cart -> at most one succeeds." A concurrent second caller
  -- blocks here until the first transaction commits (or rolls back), then
  -- proceeds against a now-consistent view — see this migration's header
  -- comment.
  select * into v_cart
  from public.carts
  where customer_session_id = v_session.id
  for update;

  if not found then
    raise exception 'ORDER_CART_EMPTY: your cart is empty';
  end if;

  -- Re-check, now that the cart is locked: a caller that lost a SAME-key
  -- race (its early pre-check above ran before the winner committed) must
  -- still return the winner's order here, not fall through and see the
  -- winner's now-emptied cart as ORDER_CART_EMPTY. A caller with a
  -- genuinely different key finds nothing here (correctly) and falls
  -- through to the cart-emptiness check below.
  select *
  into v_existing_order
  from public.orders
  where customer_session_id = v_session.id
    and idempotency_key = p_idempotency_key;

  if found then
    return v_existing_order;
  end if;

  if not exists (select 1 from public.cart_items where cart_id = v_cart.id) then
    raise exception 'ORDER_CART_EMPTY: your cart is empty';
  end if;

  -- Growth Suite A2: a welcome-reward code riding on this cart is
  -- re-validated here, under the cart lock, against the live code row —
  -- apply_reward_code() validated it when it was attached, but a code
  -- can expire, or the restaurant can switch rewards off, while a
  -- diner is still choosing dessert. The row lock serialises against
  -- any other submission carrying the same code.
  if v_cart.reward_code_id is not null then
    select * into v_reward
    from public.guest_reward_codes
    where id = v_cart.reward_code_id
    for update;

    if not found or v_reward.restaurant_id <> v_restaurant.id then
      raise exception 'REWARD_NOT_FOUND: that code couldn''t be found — remove it from your order and try again';
    end if;
    if not v_settings.guest_rewards_enabled then
      raise exception 'REWARD_DISABLED: this restaurant isn''t running the welcome reward right now — remove the code to place your order';
    end if;
    if v_reward.status = 'redeemed' then
      raise exception 'REWARD_ALREADY_USED: that code has already been used — remove it from your order and try again';
    end if;
    if v_reward.status = 'expired' or v_reward.expires_at <= now() then
      raise exception 'REWARD_EXPIRED: that code has expired — remove it from your order and try again';
    end if;
  end if;

  -- PASS 1 (validate + price only, no writes): re-validate every cart line
  -- against CURRENT menu data — see 20260823100600_submit_order_function.sql's
  -- header comment for why this re-expresses (not duplicates)
  -- src/lib/cart/validate.ts's rules in SQL. Accumulates the real subtotal
  -- so the order row can be inserted once, with final numbers — no
  -- placeholder-then-update.
  for v_cart_item in
    select id, menu_item_id, quantity
    from public.cart_items
    where cart_id = v_cart.id
    order by created_at asc
  loop
    select mi.id, mi.name, mi.price, mi.is_available, mi.category_id
    into v_menu_item
    from public.menu_items mi
    where mi.id = v_cart_item.menu_item_id
      and mi.restaurant_id = v_restaurant.id;

    if not found or not v_menu_item.is_available then
      raise exception 'ORDER_ITEM_UNAVAILABLE: an item in your cart is no longer available — please review your cart';
    end if;

    select is_active into v_category_active
    from public.categories
    where id = v_menu_item.category_id;

    if not found or not v_category_active then
      raise exception 'ORDER_ITEM_UNAVAILABLE: an item in your cart is no longer available — please review your cart';
    end if;

    v_line_modifier_total := 0;
    for v_modifier in
      select mo.price_adjustment, mo.is_available, mo.name as option_name
      from public.cart_item_modifiers cim
      join public.modifier_options mo on mo.id = cim.modifier_option_id
      where cim.cart_item_id = v_cart_item.id
    loop
      if not v_modifier.is_available then
        raise exception 'ORDER_MODIFIER_UNAVAILABLE: "%" is no longer available — please review your cart', v_modifier.option_name;
      end if;
      v_line_modifier_total := v_line_modifier_total + v_modifier.price_adjustment;
    end loop;

    for v_group in
      select id, name, is_required, min_selections, max_selections
      from public.menu_item_modifiers
      where menu_item_id = v_menu_item.id
    loop
      select count(*)
      into v_selected_count
      from public.cart_item_modifiers cim
      join public.modifier_options mo on mo.id = cim.modifier_option_id
      where cim.cart_item_id = v_cart_item.id
        and mo.modifier_id = v_group.id;

      v_effective_min := case
        when v_group.is_required then greatest(1, v_group.min_selections)
        else v_group.min_selections
      end;

      if v_selected_count < v_effective_min or v_selected_count > v_group.max_selections then
        raise exception 'ORDER_MODIFIER_INVALID: the selections for "%" are no longer valid — please review your cart', v_menu_item.name;
      end if;
    end loop;

    v_line_total := round((v_menu_item.price + v_line_modifier_total) * v_cart_item.quantity, 2);
    v_subtotal := v_subtotal + v_line_total;

    -- Growth Suite A2: remember the priciest eligible unit — the reward
    -- covers ONE unit of one line, the best one the guest is owed.
    if v_reward.id is not null then
      v_eligible := case
        when v_reward.reward_kind = 'dish'
          then v_menu_item.id = v_reward.reward_menu_item_id
        else v_menu_item.category_id = v_reward.reward_category_id
      end;
      v_unit := v_menu_item.price + v_line_modifier_total;
      if v_eligible and (v_best_unit is null or v_unit > v_best_unit) then
        v_best_unit := v_unit;
        v_reward_line_id := v_cart_item.id;
      end if;
    end if;
  end loop;

  -- Growth Suite A2: the reward comes off before tax and service
  -- charge — a free dish is not taxed as if it had been sold.
  if v_reward.id is not null then
    if v_reward_line_id is null then
      raise exception 'REWARD_NO_ELIGIBLE_ITEM: your code covers % — add it to your order, or remove the code', v_reward.reward_label;
    end if;
    v_reward_discount := case
      when v_reward.reward_kind = 'dish' then v_best_unit
      else least(v_best_unit, v_reward.reward_cap_amount)
    end;
    v_subtotal := v_subtotal - v_reward_discount;
  end if;

  v_tax := round(v_subtotal * v_restaurant.tax_rate, 2);
  v_service_charge := round(v_subtotal * v_restaurant.service_charge, 2);

  -- Allocate the order number and create the order row ONCE, with its
  -- final totals already known — no subsequent UPDATE to this row ever
  -- happens again (trg_orders_enforce_immutable_fields now guarantees
  -- that structurally). Scoped exception handling here, and only here:
  -- a concurrent call racing on the same (session, key) pair can lose the
  -- orders_unique_idempotency_per_session constraint, which we catch and
  -- resolve to the winner's row. With the cart lock above, the two
  -- idempotency checks already resolve this for the SAME-key case before
  -- reaching this insert at all — this remains as defense in depth, not
  -- the sole mechanism.
  begin
    insert into public.order_number_counters (restaurant_id, last_number)
    values (v_restaurant.id, 1)
    on conflict (restaurant_id) do update
      set last_number = order_number_counters.last_number + 1
    returning last_number into v_order_number;

    insert into public.orders (
      restaurant_id, table_id, customer_session_id, order_number, status,
      subtotal, tax, service_charge, total, currency, customer_note, idempotency_key
    ) values (
      v_restaurant.id, v_session.table_id, v_session.id, v_order_number, 'pending',
      v_subtotal, v_tax, v_service_charge, v_subtotal + v_tax + v_service_charge,
      v_restaurant.currency, v_note, p_idempotency_key
    )
    returning * into v_order;
  exception when unique_violation then
    select *
    into v_existing_order
    from public.orders
    where customer_session_id = v_session.id
      and idempotency_key = p_idempotency_key;

    if found then
      return v_existing_order;
    end if;
    raise;
  end;

  -- PASS 2: re-derive the identical per-line values (same transaction, same
  -- snapshot — nothing can have changed since pass 1) purely to write the
  -- order_items/order_item_modifiers rows now that v_order.id exists.
  for v_cart_item in
    select id, menu_item_id, quantity, spice_preference, notes
    from public.cart_items
    where cart_id = v_cart.id
    order by created_at asc
  loop
    select mi.id, mi.name, mi.price
    into v_menu_item
    from public.menu_items mi
    where mi.id = v_cart_item.menu_item_id
      and mi.restaurant_id = v_restaurant.id;

    v_line_modifier_total := 0;
    for v_modifier in
      select mo.price_adjustment
      from public.cart_item_modifiers cim
      join public.modifier_options mo on mo.id = cim.modifier_option_id
      where cim.cart_item_id = v_cart_item.id
    loop
      v_line_modifier_total := v_line_modifier_total + v_modifier.price_adjustment;
    end loop;

    v_line_total := round((v_menu_item.price + v_line_modifier_total) * v_cart_item.quantity, 2);

    -- Growth Suite A2: the reward's own line carries the discount and
    -- the code, so the kitchen ticket and the bill can both show why
    -- this line costs what it costs.
    if v_reward.id is not null and v_cart_item.id = v_reward_line_id then
      v_line_total := v_line_total - v_reward_discount;
    end if;

    insert into public.order_items (
      restaurant_id, order_id, menu_item_id, item_name, quantity,
      unit_price, modifier_total, line_total, spice_preference, notes,
      reward_code
    ) values (
      v_restaurant.id, v_order.id, v_menu_item.id, v_menu_item.name, v_cart_item.quantity,
      v_menu_item.price, v_line_modifier_total, v_line_total,
      v_cart_item.spice_preference, v_cart_item.notes,
      case when v_reward.id is not null and v_cart_item.id = v_reward_line_id
        then v_reward.code end
    )
    returning id into v_order_item_id;

    for v_modifier in
      select cim.modifier_option_id, mo.price_adjustment, mo.name as option_name, mim.name as group_name
      from public.cart_item_modifiers cim
      join public.modifier_options mo on mo.id = cim.modifier_option_id
      join public.menu_item_modifiers mim on mim.id = mo.modifier_id
      where cim.cart_item_id = v_cart_item.id
    loop
      insert into public.order_item_modifiers (
        restaurant_id, order_item_id, modifier_option_id,
        modifier_group_name, modifier_option_name, price_adjustment
      ) values (
        v_restaurant.id, v_order_item_id, v_modifier.modifier_option_id,
        v_modifier.group_name, v_modifier.option_name, v_modifier.price_adjustment
      );
    end loop;
  end loop;

  insert into public.order_status_history (restaurant_id, order_id, status, actor_type, actor_id)
  values (v_restaurant.id, v_order.id, 'pending', 'customer', v_user_id);

  -- Growth Suite A2: the code burns here, in the transaction that
  -- created the order it paid for — never earlier, so an abandoned cart
  -- or a refused submission leaves it valid, and never twice, because
  -- the replay paths above return before this point.
  if v_reward.id is not null then
    update public.guest_reward_codes
    set status = 'redeemed',
        redeemed_order_id = v_order.id,
        redeemed_at = now()
    where id = v_reward.id;

    update public.carts
    set reward_code_id = null
    where id = v_cart.id;
  end if;

  delete from public.cart_items where cart_id = v_cart.id;

  return v_order;
end;
$$;

comment on function public.submit_order(text, text) is
  'The only path from a cart to an order. Validates and prices every line against current menu data (pass 1), inserts the order once with its final totals, writes order_items/order_item_modifiers including each line''s requested spice level and note (pass 2), then the initial status-history row, then clears the submitted cart. Locks the cart row (for update) before deciding it is non-empty, so concurrent submissions of the same cart with different idempotency keys serialize rather than both succeeding — see 20260826100000_submit_order_cart_lock.sql. Since 20261204090000, a welcome-reward code attached to the cart is re-validated under the same lock, takes one eligible unit off the subtotal before tax, marks its order line with the code, and burns in this transaction. See docs/database.md#order-submission-submit_order and docs/security.md#order-submission.';

grant execute on function public.submit_order(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- transition_order_status: 'served' is when points land.
--
-- Recreated verbatim from
-- 20260824090200_transition_order_status_function.sql with exactly one
-- addition, after the status-history insert: when the target is
-- 'served', the order earns its guest their points. The guest is the
-- one this order's session captured, or — for the returning guest who
-- never re-captured — the guest whose welcome code this order
-- redeemed. The guest_point_events row is the credit: its unique
-- order_id means the counter below can only ever move once per order,
-- however this block is reached. Ticket-group transitions arrive here
-- too (recompute_order_status_from_groups performs this function), so
-- a split order earns exactly the same way as a whole one.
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
  end if;

  return v_order;
end;
$$;

comment on function public.transition_order_status(uuid, text) is
  'The only path that changes an order''s status. Derives restaurant/role/current-status entirely server-side from auth.uid() and the order''s own row; row-locks the order for the duration of the check so concurrent transition attempts resolve to exactly one success. Since 20261204090000, a transition to ''served'' also credits the order''s guest their loyalty points (one guest_point_events row per order). See docs/database.md#order-state-machine-batch-6 and docs/security.md#order-status-transitions.';

revoke execute on function public.transition_order_status(uuid, text) from public;
grant execute on function public.transition_order_status(uuid, text) to authenticated;
