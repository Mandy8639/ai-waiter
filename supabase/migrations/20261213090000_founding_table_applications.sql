-- Founding Table lead capture: applications from the marketing site.
--
-- WHY THIS TABLE. The Founding Table form
-- (src/components/marketing/founding-table-form.tsx) used to be a
-- mailto: stub: submitting opened the visitor's own email app, and a
-- lead whose owner never pressed send in that draft simply vanished.
-- The pricing page now leans on this form, so applications land here
-- first, through POST /api/founding-table, and the notification email
-- to the support address is only a pointer at the row.
--
-- WHO CAN TOUCH IT. Nobody but the server. This is the platform_settings
-- shape (20261023090000): RLS enabled with no policy for any role, and
-- the table privileges revoked from anon and authenticated as well, so
-- neither a signed-out visitor nor a restaurant owner's session can read
-- or write another restaurant's application. The API route writes with
-- the service-role client (src/lib/supabase/admin.ts), which bypasses
-- RLS, after validating the payload in application code. There is no
-- function here, so the function-grant checker has nothing to compare.
--
-- The CHECK constraints mirror the API's validation
-- (src/lib/marketing/founding-table-core.ts) the way guests' checks
-- mirror capture-core: the app layer exists so an applicant gets a
-- sentence about what to fix, and this layer exists so no other writer
-- can store a row the form would have refused.

create table public.founding_table_applications (
  id uuid primary key default gen_random_uuid(),
  restaurant text not null,
  name text not null,
  phone text not null,
  email text not null,
  location text not null,
  ordering text not null,
  -- 'new' until a human works the lead. The later states are the whole
  -- lifecycle the reply promise needs; anything richer belongs in
  -- whatever tool ends up owning follow-up, not in this table.
  status text not null default 'new',
  created_at timestamptz not null default now(),

  constraint founding_table_applications_restaurant_length
    check (char_length(btrim(restaurant)) between 1 and 120),
  constraint founding_table_applications_name_length
    check (char_length(btrim(name)) between 1 and 100),
  constraint founding_table_applications_phone_length
    check (char_length(btrim(phone)) between 7 and 32),
  constraint founding_table_applications_email_length
    check (char_length(btrim(email)) between 3 and 254),
  constraint founding_table_applications_email_shape
    check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint founding_table_applications_location_length
    check (char_length(btrim(location)) between 1 and 120),
  -- Exactly the form's options (ORDERING_OPTIONS in
  -- src/lib/marketing/founding-table-core.ts). Keep the two in step:
  -- a new option needs a migration, which is deliberate — the stored
  -- values stay a closed set a human can group by.
  constraint founding_table_applications_ordering_valid check (
    ordering in (
      'Servers take every order',
      'At the counter',
      'Another QR menu',
      'By phone',
      'A mix of these'
    )
  ),
  constraint founding_table_applications_status_valid check (
    status in ('new', 'contacted', 'accepted', 'declined')
  )
);

comment on table public.founding_table_applications is
  'Founding Table applications from the marketing site (20261213090000). Written only by POST /api/founding-table through the service-role client; no policies and no grants for anon or authenticated. The notification email points here; this row is the lead.';

-- The API's per-email throttle counts recent rows by address, and the
-- human working the leads reads newest first. One index serves both.
create index founding_table_applications_email_created_idx
  on public.founding_table_applications (email, created_at desc);

create index founding_table_applications_created_idx
  on public.founding_table_applications (created_at desc);

alter table public.founding_table_applications enable row level security;

-- No policies at all: see the header. Revoking the privileges too, so
-- the deny holds even before RLS is consulted.
revoke all on table public.founding_table_applications from anon, authenticated;
