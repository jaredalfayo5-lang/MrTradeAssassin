-- Minimal pg_cron and Vault fixtures for exercising the collector schedule
-- migration on the GitHub Actions PostgreSQL service.
create schema cron;
create schema vault;

create table cron.job (
  jobid bigserial primary key,
  jobname text not null unique,
  schedule text not null,
  command text not null
);

create function cron.alter_job(
  job_id bigint,
  schedule text default null,
  command text default null,
  database name default null,
  username name default null,
  active boolean default null
)
returns void
language sql
as $cron_alter_job$
  update cron.job as j
     set schedule = coalesce($2, j.schedule),
         command = coalesce($3, j.command)
   where j.jobid = $1;
$cron_alter_job$;

create table vault.decrypted_secrets (
  name text primary key,
  decrypted_secret text not null
);

create function cron.unschedule(p_job_id bigint)
returns boolean
language plpgsql
as $$
begin
  delete from cron.job where jobid = p_job_id;
  return found;
end;
$$;

create function cron.schedule(p_job_name text, p_schedule text, p_command text)
returns bigint
language plpgsql
as $$
declare
  v_job_id bigint;
begin
  insert into cron.job(jobname, schedule, command)
  values (p_job_name, p_schedule, p_command)
  returning jobid into v_job_id;
  return v_job_id;
end;
$$;

insert into cron.job(jobname, schedule, command)
values (
  'mrtradeassassin-deriv-tick-collector-hourly',
  '9,24,39,54 * * * *',
  'old collector schedule without an apikey header'
);


insert into cron.job(jobname, schedule, command)
select 'mrta-model-train-' || symbol, '10,25,40,55 * * * *', 'old training command'
from unnest(array[
  '1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V',
  '1HZ100V','R_10','R_25','R_50','R_75','R_100'
]) as symbols(symbol);

insert into vault.decrypted_secrets(name, decrypted_secret)
values
  ('training_project_url', 'https://example.supabase.co'),
  ('training_collector_jwt', 'anon-api-key-fixture'),
  ('training_collector_cron_token', 'cron-token-fixture');
