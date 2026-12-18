
create or replace function public.register_validated_training_model(
  p_model_name text,p_model_version text,p_artifact jsonb,p_feature_schema jsonb,p_validation_summary jsonb
) returns uuid
language plpgsql security definer set search_path=''
as $$
declare result_id uuid;
begin
  if coalesce((p_validation_summary->>'passed')::boolean,false) is not true then
    raise exception 'Model did not pass walk-forward validation';
  end if;
  insert into ai_training.model_registry(
    model_name,model_version,status,artifact,feature_schema,validation_summary,activated_at
  ) values (
    p_model_name,p_model_version,'active',p_artifact,p_feature_schema,p_validation_summary,now()
  )
  on conflict(model_name,model_version) do update set
    status='active',artifact=excluded.artifact,feature_schema=excluded.feature_schema,
    validation_summary=excluded.validation_summary,activated_at=now()
  returning id into result_id;
  return result_id;
end;
$$;
revoke all on function public.register_validated_training_model(text,text,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.register_validated_training_model(text,text,jsonb,jsonb,jsonb) to service_role;
update ai_training.model_registry
set status='active',activated_at=now()
where model_name='over-under:R_50' and model_version='walkforward-logistic-v2'
  and status='validated'
  and coalesce((validation_summary->>'passed')::boolean,false)=true;
