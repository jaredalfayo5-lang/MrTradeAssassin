do $assertions$
declare
  v_job cron.job%rowtype;
begin
  select *
    into v_job
  from cron.job
  where jobname = 'mrtradeassassin-deriv-tick-collector-hourly';

  if not found then
    raise exception 'Collector cron job is missing after migration';
  end if;

  if (select count(*) from cron.job
      where jobname = 'mrtradeassassin-deriv-tick-collector-hourly') <> 1 then
    raise exception 'Collector cron migration created duplicate schedules';
  end if;

  if v_job.schedule <> '9,24,39,54 * * * *' then
    raise exception 'Collector cron schedule changed unexpectedly: %', v_job.schedule;
  end if;

  if position('''apikey''' in v_job.command) = 0
     or position('training_collector_jwt' in v_job.command) = 0 then
    raise exception 'Collector cron command does not send the project API key separately';
  end if;

  if position('''Authorization''' in v_job.command) = 0
     or position('training_collector_cron_token' in v_job.command) = 0 then
    raise exception 'Collector cron command does not preserve the independent cron bearer token';
  end if;

  if position('anon-api-key-fixture' in v_job.command) > 0
     or position('cron-token-fixture' in v_job.command) > 0 then
    raise exception 'Collector cron command embedded a secret instead of reading Vault';
  end if;
end;
$assertions$;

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
