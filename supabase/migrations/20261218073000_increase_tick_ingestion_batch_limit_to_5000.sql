create or replace function public.ingest_training_ticks(p_symbol text, p_ticks jsonb)
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog', 'ai_training'
as $function$
declare
  inserted_count integer := 0;
  received_count integer := 0;
  min_epoch bigint;
  max_epoch bigint;
begin
  if p_symbol not in ('1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V','R_10','R_25','R_50','R_75','R_100') then
    raise exception 'Unsupported Deriv symbol';
  end if;
  if jsonb_typeof(p_ticks) <> 'array' or jsonb_array_length(p_ticks) > 5000 then
    raise exception 'Invalid tick batch';
  end if;
  select count(*), min((x->>'epoch')::bigint), max((x->>'epoch')::bigint)
    into received_count, min_epoch, max_epoch
  from jsonb_array_elements(p_ticks) x
  where (x->>'epoch') ~ '^[0-9]{1,10}$'
    and (x->>'quote') ~ '^[0-9]+([.][0-9]+)?$';
  insert into ai_training.tick_history(symbol, epoch, quote, source)
  select p_symbol, (x->>'epoch')::bigint, (x->>'quote')::numeric, 'deriv_ticks_history'
  from jsonb_array_elements(p_ticks) x
  where (x->>'epoch') ~ '^[0-9]{1,10}$'
    and (x->>'quote') ~ '^[0-9]+([.][0-9]+)?$'
  on conflict (symbol, epoch, quote) do nothing;
  get diagnostics inserted_count = row_count;
  insert into ai_training.ingestion_batches(symbol, requested_from, requested_to, rows_received, rows_inserted, status, completed_at)
  values (p_symbol, min_epoch, max_epoch, received_count, inserted_count, 'completed', now());
  return inserted_count;
end;
$function$;
revoke all on function public.ingest_training_ticks(text,jsonb) from public, anon, authenticated;
grant execute on function public.ingest_training_ticks(text,jsonb) to service_role;