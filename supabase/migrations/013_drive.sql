-- 013_drive.sql — Driving-for-Dollars mobile capture.
-- Adds photo/GPS/tag columns to leads and creates the drive-photos
-- Supabase Storage bucket (public read, per-user write).

alter table leads
  add column if not exists photo_urls text[] not null default '{}',
  add column if not exists tags text[] not null default '{}',
  add column if not exists latitude numeric,
  add column if not exists longitude numeric,
  add column if not exists captured_at timestamptz;

-- Storage bucket for drive-capture photos.
insert into storage.buckets (id, name, public)
values ('drive-photos', 'drive-photos', true)
on conflict (id) do nothing;

-- RLS policies on storage.objects: each user may only write/read/delete
-- objects inside their own "<user_id>/..." folder.
drop policy if exists "drive-photos: users upload own" on storage.objects;
create policy "drive-photos: users upload own"
  on storage.objects for insert
  with check (
    bucket_id = 'drive-photos'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "drive-photos: users read own" on storage.objects;
create policy "drive-photos: users read own"
  on storage.objects for select
  using (
    bucket_id = 'drive-photos'
    and (
      auth.uid()::text = (storage.foldername(name))[1]
      -- bucket is public, so anonymous reads of any object are also fine
      or auth.role() = 'anon'
    )
  );

drop policy if exists "drive-photos: users delete own" on storage.objects;
create policy "drive-photos: users delete own"
  on storage.objects for delete
  using (
    bucket_id = 'drive-photos'
    and auth.uid()::text = (storage.foldername(name))[1]
  );
