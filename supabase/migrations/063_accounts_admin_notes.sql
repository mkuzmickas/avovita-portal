-- 063_accounts_admin_notes.sql
--
-- Adds a private admin-only notes field on each account. Used by
-- Jenna + Mike on the client-detail side panel to keep a running log
-- of things they've observed across visits (quirky blood-draw
-- preferences, supplement responses, reschedule pattern, etc.) that
-- the client must never see.
--
-- Scope decision: single TEXT column, not a separate audit table.
-- Notes here are free-form and appended to by the same few people —
-- the read-consistency of "one blob per account" is more useful than
-- a strict per-note timeline. If Jenna ends up wanting timestamps on
-- individual entries she can date the line herself; we can promote
-- to a real table later.

alter table public.accounts
  add column if not exists admin_notes text;

comment on column public.accounts.admin_notes is
  'Admin-only free-form notes. NEVER render to the client. Used by Jenna on the consult day view to remember client-specific context across visits.';
