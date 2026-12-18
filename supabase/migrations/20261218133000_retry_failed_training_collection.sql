create or replace function public.claim_training_collection()
returns uuid
language plpgsql
security definer
set search_path to 'pg_catalog', 'ai_training'
as $function$
declare
  run_id uuid;
begin
  perform pg_advisory_xact_lock(74192026);
  if exists (
    select 1 from ai_training.ingestion_batches
    where symbol = '__collector__'
      and status in ('started','completed','partial')
      and started_at > now() - interval '14 minutes'
  ) then
    return null;
  end if;
  insert into ai_training.ingestion_batches(symbol, status)
  values ('__collector__', 'started')
  returning id into run_id;
  return run_id;
end;
$function$;
revoke all on function public.claim_training_collection() from public, anon, authenticated;
grant execute on function public.claim_training_collection() to service_role;
