-- Keep the public model-read endpoint, but make it obey caller privileges and RLS.
-- The only public rows are models that passed validation and are active/validated.
grant usage on schema ai_training to anon, authenticated;

grant select (model_name, model_version, status, artifact, feature_schema, validation_summary)
on table ai_training.model_registry to anon, authenticated;

drop policy if exists "Public can read validated model artifacts" on ai_training.model_registry;
create policy "Public can read validated model artifacts"
on ai_training.model_registry
for select
to anon, authenticated
using (status in ('validated', 'active'));

create or replace function public.get_validated_training_models()
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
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
$function$;

revoke all on function public.get_validated_training_models() from public, anon, authenticated;
grant execute on function public.get_validated_training_models() to anon, authenticated, service_role;
