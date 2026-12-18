create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.authorize_training_collector(p_token text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'training_collector_cron_token'
      and decrypted_secret = p_token
  );
$$;
revoke all on function public.authorize_training_collector(text) from public, anon, authenticated;
grant execute on function public.authorize_training_collector(text) to service_role;

do $
begin
  if not exists (select 1 from vault.decrypted_secrets where name='training_project_url') then
    perform vault.create_secret('https://calcoydizouivldqlvpn.supabase.co','training_project_url');
  end if;
  if not exists (select 1 from vault.decrypted_secrets where name='training_collector_cron_token') then
    perform vault.create_secret(encode(gen_random_bytes(32),'hex'),'training_collector_cron_token');
  end if;
end
$;

create or replace function public.fetch_training_ticks(p_symbol text,p_limit integer default 10000)
returns jsonb language sql security definer set search_path=''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('epoch',q.epoch,'quote',q.quote) order by q.epoch),'[]'::jsonb)
  from (select epoch,quote from ai_training.tick_history where symbol=p_symbol order by epoch desc limit least(greatest(p_limit,1),20000)) q;
$$;
revoke all on function public.fetch_training_ticks(text,integer) from public,anon,authenticated;
grant execute on function public.fetch_training_ticks(text,integer) to service_role;

create or replace function public.record_training_evaluation(
  p_model_name text,p_model_version text,p_symbol text,p_contract_type text,p_target text,
  p_sample_count integer,p_correct_count integer,p_accuracy numeric,p_baseline_accuracy numeric,
  p_brier_score numeric,p_log_loss numeric,p_metadata jsonb
) returns uuid language plpgsql security definer set search_path=''
as $$
declare result_id uuid;
begin
  insert into ai_training.model_evaluations(
    model_name,model_version,symbol,contract_type,target,sample_count,correct_count,
    accuracy,baseline_accuracy,brier_score,log_loss,metadata,evaluation_start,evaluation_end
  ) values (
    p_model_name,p_model_version,p_symbol,p_contract_type,p_target,p_sample_count,p_correct_count,
    p_accuracy,p_baseline_accuracy,p_brier_score,p_log_loss,p_metadata,
    coalesce((p_metadata->>'evaluation_start')::timestamptz,now()),
    coalesce((p_metadata->>'evaluation_end')::timestamptz,now())
  ) returning id into result_id;
  return result_id;
end;
$$;
revoke all on function public.record_training_evaluation(text,text,text,text,text,integer,integer,numeric,numeric,numeric,numeric,jsonb) from public,anon,authenticated;
grant execute on function public.record_training_evaluation(text,text,text,text,text,integer,integer,numeric,numeric,numeric,numeric,jsonb) to service_role;

create or replace function public.register_validated_training_model(
  p_model_name text,p_model_version text,p_artifact jsonb,p_feature_schema jsonb,p_validation_summary jsonb
) returns uuid language plpgsql security definer set search_path=''
as $$
declare result_id uuid;
begin
  if coalesce((p_validation_summary->>'passed')::boolean,false) is not true then
    raise exception 'Model did not pass walk-forward validation';
  end if;
  insert into ai_training.model_registry(model_name,model_version,status,artifact,feature_schema,validation_summary,activated_at)
  values(p_model_name,p_model_version,'validated',p_artifact,p_feature_schema,p_validation_summary,null)
  on conflict(model_name,model_version) do update set status='validated',artifact=excluded.artifact,
    feature_schema=excluded.feature_schema,validation_summary=excluded.validation_summary,activated_at=null
  returning id into result_id;
  return result_id;
end;
$$;
revoke all on function public.register_validated_training_model(text,text,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.register_validated_training_model(text,text,jsonb,jsonb,jsonb) to service_role;

select cron.schedule(
  'mrtradeassassin-deriv-tick-collector-hourly',
  '*/15 * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name='training_project_url') || '/functions/v1/deriv-tick-collector',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='training_collector_cron_token')),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  $job$
);

select cron.schedule(
  'mrta-model-train-' || symbol,
  ((ordinality - 1) * 3)::text || ' */4 * * *',
  format(
    $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name='training_project_url') || '/functions/v1/deriv-model-trainer',
        headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='training_collector_cron_token')),
        body := jsonb_build_object('symbols',jsonb_build_array(%L)),
        timeout_milliseconds := 120000
      );
    $job$,
    symbol
  )
)
from unnest(array['1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V','R_10','R_25','R_50','R_75','R_100'])
with ordinality as s(symbol,ordinality);
