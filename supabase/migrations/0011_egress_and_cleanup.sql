-- 0011: smaller downloads and a capped webhook log.
-- The app now loads lists 50 rows at a time with server-side filters and counts with head-only queries.
-- These indexes keep those queries fast as the data grows; a daily job keeps the raw webhook log at 30 days.

-- Inbox filtered by rep (owner's rep filter, and every rep's own inbox under RLS), newest first.
create index if not exists conversations_rep_status_last_idx
  on public.conversations (assigned_rep_id, status, last_message_at desc);

-- Search boxes use ilike '%text%' (Inbox: name / sender id; Clients: name / phone / city).
create extension if not exists pg_trgm with schema extensions;
create index if not exists clients_name_trgm_idx on public.clients using gin (name extensions.gin_trgm_ops);
create index if not exists clients_external_id_trgm_idx on public.clients using gin (external_id extensions.gin_trgm_ops);
create index if not exists clients_phone_trgm_idx on public.clients using gin (phone extensions.gin_trgm_ops);
create index if not exists clients_city_trgm_idx on public.clients using gin (city extensions.gin_trgm_ops);

-- Already covered by earlier migrations (a btree index reads both ways, so no desc copies needed):
--   clients_created_idx (created_at), messages_conv_created_idx (conversation_id, created_at),
--   conversations_status_last_idx (status, last_message_at desc).

-- Webhook log cleanup: rows older than 30 days are only for debugging and are the fastest-growing table.
create or replace function private.purge_webhook_events()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  delete from public.webhook_events where received_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function private.purge_webhook_events() from public, anon, authenticated;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;

-- Daily at 03:15 UTC (05:15 Cairo). Re-running this migration replaces the job instead of adding a second one.
select cron.unschedule(jobid) from cron.job where jobname = 'purge-webhook-events';
select cron.schedule('purge-webhook-events', '15 3 * * *', $$select private.purge_webhook_events()$$);
