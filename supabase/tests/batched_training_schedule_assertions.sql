do $training_assertions$
declare
  v_count integer;
  v_bad integer;
begin
  select count(*) into v_count
    from cron.job
   where jobname like 'mrta-model-train-%';
  if v_count <> 13 then
    raise exception 'Expected 13 per-market training schedules, found %', v_count;
  end if;

  select count(*) into v_bad
    from cron.job
   where jobname like 'mrta-model-train-%'
     and (
       position('families' in command) = 0
       or position('extract(minute from now())' in command) = 0
       or position('training_collector_cron_token' in command) = 0
       or position('cron-token-fixture' in command) > 0
       or position('training_project_url' in command) = 0
     );
  if v_bad <> 0 then
    raise exception 'Expected all market training schedules to rotate one family and use Vault; invalid schedules: %', v_bad;
  end if;
end;
$training_assertions$;
