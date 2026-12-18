create or replace view ai_training.live_forecast_performance as
select symbol,contract_type,model_version,
       count(*) filter(where status='resolved') as resolved_forecasts,
       count(*) filter(where status='pending') as pending_forecasts,
       count(*) filter(where status='expired') as expired_forecasts,
       avg((outcome_correct)::int) filter(where status='resolved')::numeric(8,5) as accuracy,
       avg(brier_score) filter(where status='resolved')::numeric(10,7) as brier_score,
       min(resolved_at) as first_resolved_at,max(resolved_at) as last_resolved_at
from ai_training.live_forecasts
group by symbol,contract_type,model_version;
revoke all on ai_training.live_forecast_performance from public,anon,authenticated;
grant select on ai_training.live_forecast_performance to service_role;

create or replace view ai_training.model_validation_report as
select distinct on (symbol,contract_type)
       symbol,contract_type,model_version,sample_count,accuracy,baseline_accuracy,
       brier_score,log_loss,metadata->>'reason' as rejection_reason,
       metadata->'folds' as walk_forward_folds,created_at
from ai_training.model_evaluations
order by symbol,contract_type,created_at desc;
revoke all on ai_training.model_validation_report from public,anon,authenticated;
grant select on ai_training.model_validation_report to service_role;