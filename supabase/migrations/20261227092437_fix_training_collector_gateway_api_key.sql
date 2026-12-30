-- Supabase's Edge Function gateway expects the project API key in the
-- dedicated apikey header. The cron token remains a separate application
-- credential in Authorization and is validated inside deriv-tick-collector.
--
-- Without apikey, the gateway attempts to interpret the random cron token as
-- an API key and rejects the request with 401 before the function executes.
do $migration$
declare
  v_job_id bigint;
begin
  select jobid
    into v_job_id
  from cron.job
  where jobname = 'mrtradeassassin-deriv-tick-collector-hourly'
  limit 1;

  if v_job_id is null then
    raise exception 'Expected training collector cron job was not found';
  end if;

  perform cron.unschedule(v_job_id);

  perform cron.schedule(
    'mrtradeassassin-deriv-tick-collector-hourly',
    '9,24,39,54 * * * *',
    $job$
      select net.http_post(
        url := (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'training_project_url'
        ) || '/functions/v1/deriv-tick-collector',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', (
            select decrypted_secret
            from vault.decrypted_secrets
            where name = 'training_collector_jwt'
          ),
          'Authorization', 'Bearer ' || (
            select decrypted_secret
            from vault.decrypted_secrets
            where name = 'training_collector_cron_token'
          )
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 120000
      );
    $job$
  );
end;
$migration$;
