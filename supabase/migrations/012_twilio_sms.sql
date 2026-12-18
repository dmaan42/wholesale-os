-- 012_twilio_sms.sql — per-user Twilio credentials + SMS campaigns.
-- Each customer connects their own Twilio account in Settings; SMS usage
-- is billed to THEIR Twilio account, never the app owner's.
-- Existing RLS policies ("users read own profile" / "users update own profile")
-- already cover the new profiles columns: a user can only read/write their own.
-- Safe to re-run: uses IF NOT EXISTS.
--
-- COMPLIANCE NOTE: US carriers require A2P 10DLC registration before a
-- business can send application SMS. The Settings UI surfaces this; the
-- registration itself happens in the Twilio Console (Messaging → Regulatory
-- Compliance) and cannot be automated.

alter table profiles add column if not exists twilio_account_sid text;
alter table profiles add column if not exists twilio_auth_token text;
alter table profiles add column if not exists twilio_phone_number text;

-- Per-lead SMS opt-out (set via the /api/sms-webhook STOP handler).
alter table leads add column if not exists sms_unsubscribed boolean not null default false;

-- ========================= sms_campaigns =========================
create table if not exists sms_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default '',
  message text not null default '',
  status text not null default 'sending', -- sending|completed|failed
  total_recipients int not null default 0,
  sent_count int not null default 0,
  delivered_count int not null default 0,
  failed_count int not null default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table sms_campaigns enable row level security;
drop policy if exists "users manage own sms campaigns" on sms_campaigns;
create policy "users manage own sms campaigns" on sms_campaigns
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists sms_campaigns_user_id_idx on sms_campaigns(user_id);

-- ========================= sms_recipients =========================
create table if not exists sms_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references sms_campaigns(id) on delete cascade,
  lead_id uuid references leads(id) on delete set null,
  phone text not null default '',
  status text not null default 'queued', -- queued|sent|delivered|failed|unsubscribed
  twilio_sid text,
  error text,
  created_at timestamptz default now()
);
alter table sms_recipients enable row level security;
drop policy if exists "users manage own sms recipients" on sms_recipients;
create policy "users manage own sms recipients" on sms_recipients
  for all using (
    exists (
      select 1 from sms_campaigns c
      where c.id = sms_recipients.campaign_id and c.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from sms_campaigns c
      where c.id = sms_recipients.campaign_id and c.user_id = auth.uid()
    )
  );
create index if not exists sms_recipients_campaign_id_idx on sms_recipients(campaign_id);

-- Atomic delivered-counter bump for the SMS status-callback webhook.
create or replace function increment_sms_delivered(campaign_id uuid)
returns void
language plpgsql
security definer
as $$
begin
  update sms_campaigns
  set delivered_count = delivered_count + 1,
      updated_at = now()
  where id = campaign_id;
end;
$$;
