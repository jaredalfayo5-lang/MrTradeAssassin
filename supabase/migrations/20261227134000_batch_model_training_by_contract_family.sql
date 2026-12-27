-- Split each market's training workload into one contract family per invocation.
-- The existing per-market cron schedule runs four times per hour at 15-minute
-- intervals. Minute modulo four rotates all four families across those runs.
-- This prevents Edge Worker CPU exhaustion without weakening model approval.
do $migration$
declare
  training_job record;
  market_symbol text;
  replacement_command text;
begin
  for training_job in
    select jobid, jobname
      from cron.job
     where jobname like 'mrta-model-train-%'
  loop
    market_symbol := substring(training_job.jobname from length('mrta-model-train-') + 1);
    replacement_command := format($command$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name='training_project_url') || '/functions/v1/deriv-model-trainer',
        headers := jsonb_build_object(
          'Content-Type','application/json',
          'Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='training_collector_cron_token')
        ),
        body := jsonb_build_object(
          'symbols', jsonb_build_array(%L),
          'families', jsonb_build_array(
            (array['rise-fall','over-under','even-odd','matches-differs'])[mod(extract(minute from now())::int,4)+1]
          )
        ),
        timeout_milliseconds := 120000
      );
    $command$, market_symbol);
    perform cron.alter_job(job_id := training_job.jobid, command := replacement_command);
  end loop;
end;
$migration$;
