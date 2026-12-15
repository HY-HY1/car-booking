-- Errors from both apps, for the platform admin (System page) and an email to
-- PLATFORM_ALERT_EMAIL the first time each one happens
-- (packages/core/src/monitoring/errors.ts). Kept here rather than sent to an
-- error-tracking service, so no one else sees what's in them.
--
-- One row per kind of error (its fingerprint: the app, where it happened and
-- the message with ids and numbers taken out), counted each time it repeats.
-- Rows not seen for 30 days are deleted by the weekly retention job.

create table public.error_events (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique,
  -- Which app: admin (dashboard, sign-up, super-admin, API) or booking
  -- (customers' pages, webhooks, scheduled jobs). 'core' if it couldn't tell.
  app text not null check (app in ('admin', 'booking', 'core')),
  -- server: a page, action or route failed; browser: the page crashed in the
  -- visitor's browser; background: an email, calendar sync or webhook failed
  -- after the request had answered.
  source text not null check (source in ('server', 'browser', 'background')),
  name text not null,
  message text not null,
  -- The route (/app/[tenant]/diary), action or background task. Never a full
  -- address: query strings can hold tokens.
  location text,
  -- The business it happened for, when known (its slug).
  tenant_slug text,
  method text,
  -- Next's digest, which matches the server log line for the same error.
  digest text,
  stack text,
  count int not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- When the platform was last emailed about it.
  alerted_at timestamptz,
  -- Marked fixed on the System page. It reopens if it happens again.
  resolved_at timestamptz
);

create index error_events_last_seen on public.error_events (last_seen_at desc);

alter table public.error_events enable row level security;
revoke all on public.error_events from anon;
revoke all on public.error_events from authenticated;
-- No policies: only the server (secret key) reads or writes this. The 2FA
-- rule still gets its copy (20261110120000_account_security.sql), as every
-- public table has one.
create policy "Second factor required" on public.error_events as restrictive for all to authenticated
  using ((select private.second_factor_satisfied()))
  with check ((select private.second_factor_satisfied()));

-- Records one occurrence. Returns true when the platform should be emailed:
-- the first time, again after it was marked fixed, or once a day while it
-- keeps happening; never more than 20 emails an hour across all errors.
create or replace function public.record_error(
  p_fingerprint text,
  p_app text,
  p_source text,
  p_name text,
  p_message text,
  p_location text,
  p_tenant_slug text,
  p_method text,
  p_digest text,
  p_stack text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.error_events;
  flooded boolean;
  alert boolean;
begin
  select count(*) >= 20 into flooded
  from public.error_events
  where alerted_at > now() - interval '1 hour';

  insert into public.error_events (fingerprint, app, source, name, message, location, tenant_slug, method, digest, stack, alerted_at)
  values (p_fingerprint, p_app, p_source, p_name, p_message, p_location, p_tenant_slug, p_method, p_digest, p_stack,
          case when flooded then null else now() end)
  on conflict (fingerprint) do nothing;
  if found then return not flooded; end if;

  select * into existing from public.error_events where fingerprint = p_fingerprint for update;
  alert := not flooded and (
    existing.resolved_at is not null
    or existing.alerted_at is null
    or existing.alerted_at < now() - interval '24 hours'
  );
  update public.error_events
  set count = count + 1,
      last_seen_at = now(),
      resolved_at = null,
      message = p_message,
      tenant_slug = coalesce(p_tenant_slug, tenant_slug),
      method = coalesce(p_method, method),
      digest = coalesce(p_digest, digest),
      stack = coalesce(p_stack, stack),
      alerted_at = case when alert then now() else alerted_at end
  where id = existing.id;
  return alert;
end;
$$;

revoke execute on function public.record_error(text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_error(text, text, text, text, text, text, text, text, text, text) to service_role;
