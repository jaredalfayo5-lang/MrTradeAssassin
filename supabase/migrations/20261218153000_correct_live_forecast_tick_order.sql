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
      select future.id,future.epoch,future.quote
      from (
        select t.id,t.epoch,t.quote,
               row_number() over(order by t.epoch,t.id) as tick_number
        from ai_training.tick_history t
        where t.symbol=f.symbol
          and t.id>f.issued_tick_id
          and t.epoch>=f.issued_epoch
      ) future
      where future.tick_number=f.horizon_ticks
      limit 1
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
     set status=case when scored.contract_type='rise-fall' and scored.target_quote=scored.issue_quote then 'expired' else 'resolved' end,
         actual_class=case when scored.contract_type='rise-fall' and scored.target_quote=scored.issue_quote then null else scored.actual end,
         outcome_correct=case when scored.contract_type='rise-fall' and scored.target_quote=scored.issue_quote then null else scored.predicted_class=scored.actual end,
         brier_score=case when scored.contract_type='rise-fall' and scored.target_quote=scored.issue_quote then null else scored.brier end,
         resolved_tick_id=scored.target_id,resolved_epoch=scored.target_epoch,resolved_at=now()
    from scored where f.id=scored.id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.resolve_live_model_forecasts(text) from public,anon,authenticated;
grant execute on function public.resolve_live_model_forecasts(text) to service_role;