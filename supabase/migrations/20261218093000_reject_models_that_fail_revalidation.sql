create or replace function public.reject_training_model(
  p_model_name text,p_model_version text,p_validation_summary jsonb
) returns integer
language plpgsql security definer set search_path=''
as $$
declare changed integer;
begin
  update ai_training.model_registry
  set status='rejected',validation_summary=p_validation_summary,activated_at=null
  where model_name=p_model_name and model_version=p_model_version;
  get diagnostics changed = row_count;
  return changed;
end;
$$;
revoke all on function public.reject_training_model(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.reject_training_model(text,text,jsonb) to service_role;
