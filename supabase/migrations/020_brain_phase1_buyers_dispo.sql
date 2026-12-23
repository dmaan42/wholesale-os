-- 020_brain_phase1_buyers_dispo.sql — Brain Phase 1: structured buy-box
-- fields on buyers so the Dispo board can rank buyers against a deal.
-- The legacy free-text buy_box / preferred_areas columns stay; the new
-- columns sit alongside them and power matching.
--
-- Safe to re-run: IF NOT EXISTS throughout.

alter table buyers
  add column if not exists areas text[] not null default '{}',
  add column if not exists min_price numeric,
  add column if not exists max_price numeric,
  add column if not exists property_types text[] not null default '{}',
  add column if not exists takes_assignments boolean not null default false;

alter table buyers drop constraint if exists buyers_price_range_check;
alter table buyers add constraint buyers_price_range_check
  check (
    (min_price is null or min_price >= 0)
    and (max_price is null or max_price >= 0)
    and (min_price is null or max_price is null or max_price >= min_price)
  );

create index if not exists buyers_user_max_price_idx
  on buyers (user_id, max_price desc);
