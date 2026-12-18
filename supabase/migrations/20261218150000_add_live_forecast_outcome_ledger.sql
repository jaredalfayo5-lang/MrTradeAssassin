-- Durable, delayed-outcome ledger for live Hybrid Engine model forecasts.
-- Forecasts are issued against a specific stored tick id and resolved only after
-- the requested number of subsequent ticks have arrived for that same market.
create table if not exists ai_training.live_forecasts (
  id uuid primary key default gen_random_uuid(),
  prediction_key text not null unique,
  symbol text not null,
  contract_type text not null check (contract_type in ('rise-fall','over-under','even-odd','matches-differs')),
  model_version text not null,
  issued_tick_id bigint not null,
  issued_epoch bigint not null,
  issue_quote numeric not null check (issue_quote > 0),
  horizon_ticks integer not null check (horizon_ticks between 1 and 100),
  decimals integer not null check (decimals between 0 and 10),
  predicted_class integer not null check (predicted_class between 0 and 9),
  probabilities jsonb not null,
  status text not null default 'pending' check (status in ('pending','resolved','expired')),
  actual_class integer check (actual_class between 0 and 9),
  outcome_correct boolean,
  brier_score numeric,
  resolved_tick_id bigint,
  resolved_epoch bigint,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  check (jsonb_typeof(probabilities) = 'array')
);
create index if not exists live_forecasts_pending_market_idx
  on ai_training.live_forecasts(symbol, issued_tick_id) where status='pending';
create index if not exists live_forecasts_report_idx
  on ai_training.live_forecasts(symbol,contract_type,model_version,resolved_at desc)
  where status='resolved';
alter table ai_training.live_forecasts enable row level security;
revoke all on ai_training.live_forecasts from public, anon, authenticated;
grant select,insert,update on ai_training.live_forecasts to service_role;

create or replace function public.record_live_model_forecast(
  p_prediction_key text,p_symbol text,p_contract_type text,p_model_version text,
  p_issued_epoch bigint,p_issue_quote numeric,p_horizon_ticks integer,p_decimals integer,
  p_predicted_class integer,p_probabilities jsonb
) returns uuid
language plpgsql security definer set search_path=''
as $$
declare v_id uuid; v_tick_id bigint; v_classes integer;
begin
  if p_symbol not in ('1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V','R_10','R_25','R_50','R_75','R_100')
     or p_contract_type not in ('rise-fall','over-under','even-odd','matches-differs')
     or p_horizon_ticks not between 1 and 100 or p_decimals not between 0 and 10
     or p_issue_quote <= 0 or jsonb_typeof(p_probabilities) <> 'array' then
    raise exception 'Invalid live forecast payload';
  end if;
  v_classes := case when p_contract_type='matches-differs' then 10 else 2 end;
  if jsonb_array_length(p_probabilities) <> v_classes
     or p_predicted_class < 0 or p_predicted_class >= v_classes then
    raise exception 'Forecast class/probability dimensions do not match contract family';
  end if;
  select id into v_tick_id from ai_training.tick_history
   where symbol=p_symbol and epoch=p_issued_epoch and quote=p_issue_quote
   order by id desc limit 1;
  if v_tick_id is null then raise exception 'Issue tick is not present in training history'; end if;
  insert into ai_training.live_forecasts(
    prediction_key,symbol,contract_type,model_version,issued_tick_id,issued_epoch,
    issue_quote,horizon_ticks,decimals,predicted_class,probabilities
  ) values (
    p_prediction_key,p_symbol,p_contract_type,p_model_version,v_tick_id,p_issued_epoch,
    p_issue_quote,p_horizon_ticks,p_decimals,p_predicted_class,p_probabilities
  ) on conflict(prediction_key) do update set prediction_key=excluded.prediction_key
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.record_live_model_forecast(text,text,text,text,bigint,numeric,integer,integer,integer,jsonb) from public,anon,authenticated;
grant execute on function public.record_live_model_forecast(text,text,text,text,bigint,numeric,integer,integer,integer,jsonb) to service_role;

create or replace function public.resolve_live_model_forecasts(p_symbol text)
returns integer
language plpgsql security definer set search_path=''
as $$
declare v_count integer;
begin
  with ready as (
    select f.id,f.contract_type,f.issue_quote,f.decimals,f.predicted_class,f.probabilities,
           target.id as target_id,target.epoch as target_epoch,target.quote as target_quote
    from ai_training.live_forecasts f
    join lateral (
      select t.id,t.epoch,t.quote
      from ai_training.tick_history t
      where t.symbol=f.symbol and t.id>f.issued_tick_id
      order by t.id
      offset f.horizon_ticks-1 limit 1
    ) target on true
    where f.symbol=p_symbol and f.status='pending'
  ), labels as (
    select ready.*,
      case
        when contract_type='rise-fall' then case when target_quote>issue_quote then 1 else 0 end
        when contract_type='over-under' then case when mod((round(target_quote,decimals)*power(10::numeric,decimals))::bigint,10)>4 then 1 else 0 end
        when contract_type='even-odd' then case when mod((round(target_quote,decimals)*power(10::numeric,decimals))::bigint,10)%2=0 then 1 else 0 end
        else mod((round(target_quote,decimals)*power(10::numeric,decimals))::bigint,10)
      end as actual
    from ready
  ), scored as (
    select labels.*,
      (select avg((probability.value::numeric - case when probability.ordinality=labels.actual+1 then 1 else 0 end)^2)
       from jsonb_array_elements_text(labels.probabilities) with ordinality as probability(value,ordinality)) as brier
    from labels
  )
  update ai_training.live_forecasts f
     set status='resolved',actual_class=scored.actual,
         outcome_correct=(scored.predicted_class=scored.actual),
         brier_score=scored.brier,resolved_tick_id=scored.target_id,
         resolved_epoch=scored.target_epoch,resolved_at=now()
    from scored where f.id=scored.id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.resolve_live_model_forecasts(text) from public,anon,authenticated;
grant execute on function public.resolve_live_model_forecasts(text) to service_role;

create or replace view ai_training.live_forecast_performance as
select symbol,contract_type,model_version,count(*) as resolved_forecasts,
       avg((outcome_correct)::int)::numeric(8,5) as accuracy,
       avg(brier_score)::numeric(10,7) as brier_score,
       count(*) filter(where status='pending') as pending_forecasts,
       min(resolved_at) as first_resolved_at,max(resolved_at) as last_resolved_at
from ai_training.live_forecasts
where status='resolved'
group by symbol,contract_type,model_version;
revoke all on ai_training.live_forecast_performance from public,anon,authenticated;
grant select on ai_training.live_forecast_performance to service_role;

create or replace function public.ingest_training_ticks(p_symbol text,p_ticks jsonb)
returns integer language plpgsql security definer
set search_path=''
as $$
declare inserted_count integer:=0; received_count integer:=0; min_epoch bigint; max_epoch bigint;
begin
  if p_symbol not in ('1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V','R_10','R_25','R_50','R_75','R_100') then
    raise exception 'Unsupported Deriv symbol';
  end if;
  if jsonb_typeof(p_ticks)<>'array' or jsonb_array_length(p_ticks)>5000 then raise exception 'Invalid tick batch'; end if;
  select count(*),min((x->>'epoch')::bigint),max((x->>'epoch')::bigint)
    into received_count,min_epoch,max_epoch
  from jsonb_array_elements(p_ticks) x
  where (x->>'epoch') ~ '^[0-9]{1,10}$' and (x->>'quote') ~ '^[0-9]+([.][0-9]+)?$';
  insert into ai_training.tick_history(symbol,epoch,quote,source)
  select p_symbol,(x->>'epoch')::bigint,(x->>'quote')::numeric,'deriv_ticks_history'
  from jsonb_array_elements(p_ticks) x
  where (x->>'epoch') ~ '^[0-9]{1,10}$' and (x->>'quote') ~ '^[0-9]+([.][0-9]+)?$'
  on conflict(symbol,epoch,quote) do nothing;
  get diagnostics inserted_count=row_count;
  insert into ai_training.ingestion_batches(symbol,requested_from,requested_to,rows_received,rows_inserted,status,completed_at)
  values(p_symbol,min_epoch,max_epoch,received_count,inserted_count,'completed',now());
  perform public.resolve_live_model_forecasts(p_symbol);
  return inserted_count;
end;
$$;
revoke all on function public.ingest_training_ticks(text,jsonb) from public,anon,authenticated;
grant execute on function public.ingest_training_ticks(text,jsonb) to service_role;
