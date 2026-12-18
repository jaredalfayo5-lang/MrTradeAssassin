create or replace function public.get_validated_training_models()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'model_name', model_name,
        'model_version', model_version,
        'artifact', artifact,
        'feature_schema', feature_schema,
        'validation_summary', validation_summary
      ) order by model_name
    ),
    '[]'::jsonb
  )
  from ai_training.model_registry
  where status in ('validated', 'active');
$$;
revoke all on function public.get_validated_training_models() from public;
grant execute on function public.get_validated_training_models() to anon, authenticated, service_role;
