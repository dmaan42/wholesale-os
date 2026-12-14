-- 014_contact_safety.sql — honest consent and dispatch-safety fields.
-- Defaults are deliberately ineligible/unknown: importing or skip-tracing
-- a lead never creates consent. Email bulk tools require opted_in/existing;
-- SMS requires opted_in. Automated calls require do_not_call=false and a
-- recipient timezone. Safe to re-run.
alter table leads add column if not exists email_consent_status text not null default 'unknown';
alter table leads add column if not exists sms_consent_status text not null default 'unknown';
alter table leads add column if not exists consent_source text;
alter table leads add column if not exists consent_recorded_at timestamptz;
alter table leads add column if not exists recipient_timezone text;
alter table leads add column if not exists do_not_call boolean;
alter table leads add column if not exists distress_reason text;
