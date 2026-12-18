create unique index if not exists live_forecasts_one_per_tick
on ai_training.live_forecasts(symbol,contract_type,model_version,issued_tick_id);

create or replace function public.record_live_model_forecast(
  p_prediction_key text,p_symbol text,p_contract_type text,p_model_version text,
  p_issued_epoch bigint,p_issue_quote numeric,p_horizon_ticks integer,p_decimals integer,
  p_predicted_class integer,p_probabilities jsonb
) returns uuid
language plpgsql security definer set search_path=''
as $$
declare v_id uuid; v_tick_id bigint; v_classes integer; v_probability_sum numeric; v_schema jsonb;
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
  select coalesce(sum(value::numeric),0) into v_probability_sum
    from jsonb_array_elements_text(p_probabilities) as probabilities(value);
  if abs(v_probability_sum-1)>0.002 or exists(
    select 1 from jsonb_array_elements_text(p_probabilities) probabilities(value)
    where value::numeric<0 or value::numeric>1
  ) then raise exception 'Invalid forecast probability distribution'; end if;
  select feature_schema into v_schema
    from ai_training.model_registry
   where model_name=p_contract_type||':'||p_symbol and model_version=p_model_version
     and status='active' and coalesce((validation_summary->>'passed')::boolean,false)=true
     and feature_schema->>'feature_version'='compact-v1' and feature_schema->>'features'='76'
   limit 1;
  if v_schema is null then raise exception 'Forecast model is not an active validated runtime-compatible model'; end if;
  insert into ai_training.tick_history(symbol,epoch,quote,source)
  values(p_symbol,p_issued_epoch,p_issue_quote,'hybrid_live_forecast')
  on conflict(symbol,epoch,quote) do nothing;
  select id into v_tick_id from ai_training.tick_history
   where symbol=p_symbol and epoch=p_issued_epoch and quote=p_issue_quote
   order by id desc limit 1;
  if v_tick_id is null then raise exception 'Could not persist issue tick'; end if;
  insert into ai_training.live_forecasts(
    prediction_key,symbol,contract_type,model_version,issued_tick_id,issued_epoch,
    issue_quote,horizon_ticks,decimals,predicted_class,probabilities
  ) values (
    p_prediction_key,p_symbol,p_contract_type,p_model_version,v_tick_id,p_issued_epoch,
    p_issue_quote,p_horizon_ticks,p_decimals,p_predicted_class,p_probabilities
  ) on conflict(symbol,contract_type,model_version,issued_tick_id)
  do update set prediction_key=excluded.prediction_key
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.record_live_model_forecast(text,text,text,text,bigint,numeric,integer,integer,integer,jsonb) from public,anon,authenticated;
grant execute on function public.record_live_model_forecast(text,text,text,text,bigint,numeric,integer,integer,integer,jsonb) to service_role;