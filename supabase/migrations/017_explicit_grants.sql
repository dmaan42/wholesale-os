-- 017_explicit_grants.sql — make a fresh Supabase project usable without
-- relying on dashboard/default table privileges.
--
-- Staging proved the bug on 2026-12-14: migrations 001-016 applied, but an
-- authenticated read failed with 42501 "permission denied for table leads".
-- RLS policies decide which rows a role may touch; they do not grant the
-- underlying table privilege. Production may have manual/default grants,
-- so this forward migration states the whole intended matrix explicitly.
--
-- Audited against the browser client, signed-in API routes, service-role
-- webhooks/pumps, and RPC calls. No blanket grants and no default-privilege
-- change: a future table must make its own access decision. There are no
-- public sequences (all IDs are UUIDs or text). Safe to re-run.
--
-- Authenticated (always still constrained by RLS):
--   profiles          015 non-secret columns only; update full_name only
--   leads             select/insert/update/delete
--   buyers            select/insert/delete (the app has no buyer edit)
--   call_logs, campaigns, campaign_contacts
--                     select/insert/update/delete (including the signed-in
--                     campaign pump and failed-launch cleanup)
--   skip_trace_usage  select only (server records usage)
--   email/mail/SMS campaigns and children
--                     select/insert/update/delete (signed-in routes create,
--                     update results, and clean up failed launches)
--   public_leads, stripe_webhook_events: none
-- Anon: insert public_leads and execute the unsubscribe capability only.
-- Service role: only the direct table operations its routes perform.
-- SECURITY DEFINER functions run as their owner and need no caller table
-- grants beyond execute.

grant usage on schema public to anon, authenticated, service_role;
revoke create on schema public from public, anon, authenticated, service_role;

-- Start from a known state, including any stray column grants (a table-level
-- REVOKE alone does not necessarily remove column privileges). This is the
-- fixed 001-016 table list, not every future table in the schema.
do $$
declare
  r record;
begin
  for r in
    select c.relname as tbl, a.attname as col
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
     where n.nspname = 'public'
       and c.relname in (
         'profiles','leads','buyers','call_logs','campaigns',
         'campaign_contacts','skip_trace_usage','email_campaigns',
         'email_recipients','mail_campaigns','mail_pieces','sms_campaigns',
         'sms_recipients','public_leads','stripe_webhook_events')
       and a.attnum > 0 and not a.attisdropped
  loop
    execute format(
      'revoke all (%I) on table public.%I from public, anon, authenticated, service_role',
      r.col, r.tbl);
  end loop;
end;
$$;

revoke all on table
  public.profiles, public.leads, public.buyers, public.call_logs,
  public.campaigns, public.campaign_contacts, public.skip_trace_usage,
  public.email_campaigns, public.email_recipients, public.mail_campaigns,
  public.mail_pieces, public.sms_campaigns, public.sms_recipients,
  public.public_leads, public.stripe_webhook_events
from public, anon, authenticated, service_role;

-- ============================ authenticated ============================
-- Exactly the 015 profile boundary: no table grant, no secrets/billing ID.
grant select (
  id, email, full_name, subscription_status, created_at,
  bland_from_number, elevenlabs_agent_id, elevenlabs_phone_number_id,
  twilio_account_sid, twilio_caller_number, twilio_phone_number,
  resend_from_email, resend_from_name, business_address
) on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;

grant select, insert, update, delete on table
  public.leads,
  public.call_logs, public.campaigns, public.campaign_contacts,
  public.email_campaigns, public.email_recipients,
  public.mail_campaigns, public.mail_pieces,
  public.sms_campaigns, public.sms_recipients
to authenticated;

-- The UI lists, adds, and deletes buyers; it never edits one.
grant select, insert, delete on table public.buyers to authenticated;

-- Users see their own usage; only the server can record it.
grant select on table public.skip_trace_usage to authenticated;

-- ================================ anon =================================
grant insert on table public.public_leads to anon;

-- ============================= service role ============================
-- Credential/billing reads and updates; profiles are created by the auth
-- trigger, not by an API route.
grant select, update on table public.profiles to service_role;

-- Webhooks and the background pump read/update leads, create and advance
-- call logs, and advance campaigns/contacts. Launch/cleanup deletes are
-- signed-in routes, so the service role gets no delete here.
grant select, update on table public.leads to service_role;
grant select, insert, update on table public.call_logs to service_role;
grant select, update on table
  public.campaigns, public.campaign_contacts
to service_role;

-- Skip-trace metering is the one server insert; reads are user-scoped.
grant insert on table public.skip_trace_usage to service_role;

-- Twilio STOP marks recipients unsubscribed. Delivery status and counters
-- go through the SECURITY DEFINER function below. Email and direct-mail
-- routes are signed-in (unsubscribe is SECURITY DEFINER), so no direct
-- service grants are needed for those tables or buyers/public_leads.
-- SELECT too: Postgres requires it for columns read by the UPDATE filter.
grant select, update on table public.sms_recipients to service_role;

-- Stripe webhook idempotency: lookup plus upsert.
grant select, insert, update on table public.stripe_webhook_events
  to service_role;

-- =============================== functions =============================
-- Trigger functions are not RPCs. Firing a trigger does not require the
-- caller to hold EXECUTE, so nobody gets direct execute.
revoke all on function public.handle_new_user()
  from public, anon, authenticated, service_role;
revoke all on function public.touch_updated_at()
  from public, anon, authenticated, service_role;
revoke all on function public.protect_profile_columns()
  from public, anon, authenticated, service_role;
revoke all on function public.validate_child_lead_tenant()
  from public, anon, authenticated, service_role;
revoke all on function public.validate_owned_lead_tenant()
  from public, anon, authenticated, service_role;

-- The email link route uses the anon key; the unguessable recipient UUID
-- is the capability and 015 scopes the write to the campaign owner.
revoke all on function public.unsubscribe_email_recipient(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.unsubscribe_email_recipient(uuid)
  to anon, service_role;

revoke all on function public.increment_sms_delivered(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.increment_sms_delivered(uuid)
  to service_role;
revoke all on function public.apply_sms_delivery_status(uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.apply_sms_delivery_status(uuid, text, text, text)
  to service_role;
