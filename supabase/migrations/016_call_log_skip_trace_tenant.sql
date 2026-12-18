-- 016_call_log_skip_trace_tenant.sql — close the remaining cross-tenant
-- lead-link gap from the staging security review.
--
-- call_logs and skip_trace_usage each have a required user_id and a
-- nullable lead_id. RLS already keeps clients inside their own rows, and
-- skip-trace usage is server-written, but neither table previously proved
-- that a linked lead belongs to that same user. Triggers enforce the rule
-- for clients and the service role alike, behind the scenes: the lead must
-- belong to user_id, or lead_id must be null.
--
-- Legitimate flows keep working: single calls fetch the lead through the
-- caller's RLS first, campaign pumps use the campaign owner and contacts
-- already tenant-checked by 015, manual call logs may have no lead, and
-- skip tracing fetches the caller's own lead before the server records
-- usage. Deleting a lead still sets lead_id to null.
--
-- Existing invalid links are severed by setting only lead_id to null; the
-- call/usage history itself is kept. Safe to re-run. NOT applied by this
-- change; staging must prove it first.

update public.call_logs c
   set lead_id = null
 where c.lead_id is not null
   and not exists (
     select 1 from public.leads l
      where l.id = c.lead_id and l.user_id = c.user_id
   );

update public.skip_trace_usage s
   set lead_id = null
 where s.lead_id is not null
   and not exists (
     select 1 from public.leads l
      where l.id = s.lead_id and l.user_id = s.user_id
   );

create or replace function public.validate_owned_lead_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name not in ('call_logs', 'skip_trace_usage') then
    raise exception 'unsupported owned table %', tg_table_name;
  end if;
  if new.lead_id is not null and not exists (
    select 1 from public.leads
     where id = new.lead_id and user_id = new.user_id
  ) then
    raise exception 'lead does not belong to row owner';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_owned_lead_tenant()
  from public, anon, authenticated;

drop trigger if exists call_logs_tenant on public.call_logs;
create trigger call_logs_tenant
  before insert or update of user_id, lead_id
  on public.call_logs
  for each row execute function public.validate_owned_lead_tenant();

drop trigger if exists skip_trace_usage_tenant on public.skip_trace_usage;
create trigger skip_trace_usage_tenant
  before insert or update of user_id, lead_id
  on public.skip_trace_usage
  for each row execute function public.validate_owned_lead_tenant();

-- Defense in depth for direct client call-log writes. The trigger above
-- remains the service-role-proof rule. Skip-trace usage needs no client
-- policy change: 005 already refuses all direct client writes.
drop policy if exists "users manage own call_logs" on public.call_logs;
create policy "users manage own call_logs" on public.call_logs
  for all
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and (
      lead_id is null
      or exists (
        select 1 from public.leads l
         where l.id = lead_id and l.user_id = user_id
      )
    )
  );
