-- 009_lob.sql — per-user Lob credentials + direct mail campaigns.
-- Each customer connects their own Lob account in Settings; printing and
-- postage are billed to THEIR Lob account, never the app owner's.
-- Existing RLS policies ("users read own profile" / "users update own profile")
-- already cover the new profiles column: a user can only read/write their own key.
-- Safe to re-run: uses IF NOT EXISTS.

alter table profiles add column if not exists lob_api_key text;

-- ========================= mail_campaigns =========================
create table if not exists mail_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default '',
  type text not null default 'postcard', -- postcard|letter
  status text not null default 'sending', -- sending|completed|failed
  total_pieces int not null default 0,
  sent_count int not null default 0,
  failed_count int not null default 0,
  estimated_cost_cents int not null default 0,
  test_mode boolean not null default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table mail_campaigns enable row level security;
drop policy if exists "users manage own mail campaigns" on mail_campaigns;
create policy "users manage own mail campaigns" on mail_campaigns
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists mail_campaigns_user_id_idx on mail_campaigns(user_id);

-- ========================= mail_pieces =========================
create table if not exists mail_pieces (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references mail_campaigns(id) on delete cascade,
  lead_id uuid references leads(id) on delete set null,
  lob_id text,
  status text not null default 'queued', -- queued|sent|in_transit|delivered|failed
  expected_delivery_date date,
  error text,
  created_at timestamptz default now()
);
alter table mail_pieces enable row level security;
drop policy if exists "users manage own mail pieces" on mail_pieces;
create policy "users manage own mail pieces" on mail_pieces
  for all using (
    exists (
      select 1 from mail_campaigns mc
      where mc.id = mail_pieces.campaign_id and mc.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from mail_campaigns mc
      where mc.id = mail_pieces.campaign_id and mc.user_id = auth.uid()
    )
  );
create index if not exists mail_pieces_campaign_id_idx on mail_pieces(campaign_id);
