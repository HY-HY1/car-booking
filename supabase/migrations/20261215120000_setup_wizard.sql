-- The setup wizard (dashboard → Setup): which of its steps the business has
-- been through, so it picks up where it left off on any device and skipped
-- optional steps don't keep coming back. Shape: { "seen": ["welcome", ...] }.
-- Whether a step is actually done is worked out from the business's own data
-- (packages/core/src/onboarding/wizard.ts); this only remembers the visits.
--
-- Written by the server with the secret key, after checking the person can
-- run setup (owners and managers; managers can't update tenants themselves),
-- so it gets no update grant. Members read it with the rest of the row.

alter table public.tenants
  add column setup_progress jsonb not null default '{}'::jsonb;
