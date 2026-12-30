-- Alpha Bot's durable, demo-only session and trade ledger.
-- Identity is derived from a server-side HMAC of the Deriv account ID.
-- This project authenticates trading users with Deriv OAuth; it does not assume
-- that a Supabase Auth user exists. All table access is service-role only.
-- No purchase RPC or purchase permission is created by this migration.

create schema if not exists alpha_private;
revoke all on schema alpha_private from public, anon, authenticated;
grant usage on schema alpha_private to service_role;

create table if not exists public.alpha_bot_sessions (
    id uuid primary key default gen_random_uuid(),
    account_key text not null check (account_key ~ '^[a-f0-9]{64}$'),
    environment text not null default 'demo' check (environment = 'demo'),
    state text not null default 'idle'
        check (state in ('idle', 'running', 'paused', 'stopping', 'stopped')),
    currency text not null check (currency ~ '^[A-Z]{3,8}$'),
    stop_loss numeric(20, 8) not null check (stop_loss > 0),
    target_profit numeric(20, 8) not null check (target_profit > 0),
    max_stake numeric(20, 8) not null check (max_stake > 0),
    max_combined_exposure numeric(20, 8) not null check (max_combined_exposure > 0),
    realized_pnl numeric(20, 8) not null default 0,
    open_exposure numeric(20, 8) not null default 0 check (open_exposure >= 0),
    revision bigint not null default 0 check (revision >= 0),
    stop_reason text,
    started_at timestamptz,
    stopped_at timestamptz,
    heartbeat_at timestamptz,
    archived_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint alpha_bot_stake_within_exposure check (max_stake <= max_combined_exposure)
);
create unique index if not exists alpha_bot_one_active_session_per_account
    on public.alpha_bot_sessions(account_key)
    where state in ('running', 'paused', 'stopping') and archived_at is null;
create index if not exists alpha_bot_sessions_account_recent_idx
    on public.alpha_bot_sessions(account_key, created_at desc);

create table if not exists public.alpha_bot_trades (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.alpha_bot_sessions(id) on delete restrict,
    account_key text not null check (account_key ~ '^[a-f0-9]{64}$'),
    idempotency_key text not null,
    symbol text not null,
    contract_type text not null
        check (contract_type in ('rise-fall', 'over-under', 'even-odd', 'matches-differs')),
    contract_code text not null,
    proposal_id text,
    deriv_contract_id text,
    status text not null default 'candidate'
        check (status in ('candidate', 'proposal_approved', 'purchase_pending',
                          'purchase_unknown', 'open', 'won', 'lost', 'sold',
                          'rejected', 'cancelled')),
    stake numeric(20, 8) not null check (stake > 0),
    buy_price numeric(20, 8) check (buy_price is null or buy_price > 0),
    payout numeric(20, 8) check (payout is null or payout >= 0),
    expected_value numeric(20, 8),
    profit numeric(20, 8),
    currency text not null check (currency ~ '^[A-Z]{3,8}$'),
    proposal_expires_at timestamptz,
    purchase_requested_at timestamptz,
    purchased_at timestamptz,
    settled_at timestamptz,
    last_reconciled_at timestamptz,
    archive_batch_id uuid,
    archived_at timestamptz,
    metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint alpha_bot_trade_idempotency_unique unique(account_key, idempotency_key),
    constraint alpha_bot_deriv_contract_unique unique(deriv_contract_id)
);
create index if not exists alpha_bot_trades_session_recent_idx
    on public.alpha_bot_trades(session_id, created_at desc);
create index if not exists alpha_bot_trades_account_recent_idx
    on public.alpha_bot_trades(account_key, created_at desc);
create index if not exists alpha_bot_trades_reconciliation_idx
    on public.alpha_bot_trades(status, last_reconciled_at)
    where status in ('purchase_pending', 'purchase_unknown', 'open');

create table if not exists public.alpha_bot_session_events (
    id bigint generated always as identity primary key,
    session_id uuid not null references public.alpha_bot_sessions(id) on delete restrict,
    account_key text not null check (account_key ~ '^[a-f0-9]{64}$'),
    event_type text not null
        check (event_type in ('session_started', 'session_paused', 'session_resumed',
                              'stop_requested', 'stop_confirmed', 'risk_limit_reached',
                              'connection_lost', 'connection_restored', 'trade_archived',
                              'reconciliation_required', 'safety_block', 'purchase_reconciled')),
    severity text not null default 'info'
        check (severity in ('info', 'warning', 'critical')),
    details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
    created_at timestamptz not null default now()
);
create index if not exists alpha_bot_session_events_recent_idx
    on public.alpha_bot_session_events(session_id, created_at desc);

alter table public.alpha_bot_sessions enable row level security;
alter table public.alpha_bot_trades enable row level security;
alter table public.alpha_bot_session_events enable row level security;
revoke all on public.alpha_bot_sessions from public, anon, authenticated;
revoke all on public.alpha_bot_trades from public, anon, authenticated;
revoke all on public.alpha_bot_session_events from public, anon, authenticated;
grant all on public.alpha_bot_sessions to service_role;
grant all on public.alpha_bot_trades to service_role;
grant select, insert on public.alpha_bot_session_events to service_role;
grant usage, select on sequence public.alpha_bot_session_events_id_seq to service_role;

comment on table public.alpha_bot_sessions is
    'Persistent Alpha Bot sessions. Demo-only by database constraint; trusted server-side writes only.';
comment on column public.alpha_bot_sessions.account_key is
    'HMAC-SHA-256 pseudonym of the verified Deriv account ID; raw account IDs and tokens are not stored.';
comment on table public.alpha_bot_trades is
    'Idempotent Alpha Bot trade ledger with ambiguous-purchase reconciliation and archive fields.';
comment on table public.alpha_bot_session_events is
    'Append-only Alpha Bot safety and session lifecycle audit history.';

create or replace function alpha_private.reject_alpha_event_mutation()
returns trigger language plpgsql set search_path = ''
as $$
begin
    raise exception 'Alpha Bot session events are append-only';
end;
$$;
revoke all on function alpha_private.reject_alpha_event_mutation() from public, anon, authenticated;
grant execute on function alpha_private.reject_alpha_event_mutation() to service_role;
drop trigger if exists alpha_bot_session_events_append_only on public.alpha_bot_session_events;
create trigger alpha_bot_session_events_append_only
    before update or delete on public.alpha_bot_session_events
    for each row execute function alpha_private.reject_alpha_event_mutation();

create or replace function public.alpha_bot_start_demo_session(
    p_account_key text, p_currency text, p_stop_loss numeric, p_target_profit numeric,
    p_max_stake numeric, p_max_combined_exposure numeric
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_session_id uuid;
begin
    if p_account_key !~ '^[a-f0-9]{64}$'
       or p_currency !~ '^[A-Z]{3,8}$'
       or p_stop_loss <= 0 or p_target_profit <= 0
       or p_max_stake <= 0 or p_max_combined_exposure <= 0
       or p_max_stake > p_max_combined_exposure
       or p_stop_loss > 1000000000 or p_target_profit > 1000000000
       or p_max_stake > 1000000000 or p_max_combined_exposure > 1000000000 then
        raise exception 'Invalid Alpha Bot session risk settings';
    end if;

    if exists (
        select 1 from public.alpha_bot_sessions s
        where s.account_key = p_account_key
          and s.state in ('running', 'paused', 'stopping')
          and s.archived_at is null
    ) then
        raise exception 'An active Alpha Bot session already exists';
    end if;

    insert into public.alpha_bot_sessions(
        account_key, environment, state, currency, stop_loss, target_profit,
        max_stake, max_combined_exposure, started_at, heartbeat_at
    ) values (
        p_account_key, 'demo', 'running', p_currency, p_stop_loss, p_target_profit,
        p_max_stake, p_max_combined_exposure, now(), now()
    ) returning id into v_session_id;

    insert into public.alpha_bot_session_events(session_id, account_key, event_type, details)
    values (v_session_id, p_account_key, 'session_started',
            jsonb_build_object('environment', 'demo', 'execution_enabled', false));
    return v_session_id;
end;
$$;
revoke all on function public.alpha_bot_start_demo_session(text,text,numeric,numeric,numeric,numeric)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_start_demo_session(text,text,numeric,numeric,numeric,numeric)
    to service_role;

create or replace function public.alpha_bot_request_stop(
    p_account_key text, p_session_id uuid, p_reason text default 'user_requested'
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_updated integer; v_released numeric := 0;
begin
    -- Lock the session first. Reservation creation and purchase claims use the
    -- same session-before-trade lock order, so STOP cannot race a new buy claim.
    update public.alpha_bot_sessions
       set state = 'stopping', stop_reason = left(coalesce(p_reason, 'user_requested'), 120),
           revision = revision + 1, updated_at = now()
     where id = p_session_id and account_key = p_account_key
       and state in ('running', 'paused', 'stopping');
    get diagnostics v_updated = row_count;
    if v_updated > 0 then
        with released as (
            update public.alpha_bot_trades
               set status = 'cancelled', settled_at = now(), updated_at = now(),
                   metadata = metadata || jsonb_build_object(
                     'reservation_released', true, 'release_reason', 'session_stop_before_purchase'
                   )
             where session_id = p_session_id and account_key = p_account_key
               and status = 'proposal_approved'
             returning stake
        )
        select coalesce(sum(stake), 0) into v_released from released;

        if v_released > 0 then
            update public.alpha_bot_sessions
               set open_exposure = greatest(0, open_exposure - v_released),
                   revision = revision + 1, updated_at = now()
             where id = p_session_id and account_key = p_account_key;
        end if;

        insert into public.alpha_bot_session_events(session_id, account_key, event_type, severity, details)
        values (p_session_id, p_account_key, 'stop_requested', 'warning',
                jsonb_build_object('reason', left(coalesce(p_reason, 'user_requested'), 120),
                                   'unsubmitted_reservations_released', v_released));
        return true;
    end if;
    return false;
end;
$$;
revoke all on function public.alpha_bot_request_stop(text,uuid,text) from public, anon, authenticated;
grant execute on function public.alpha_bot_request_stop(text,uuid,text) to service_role;

create or replace function public.alpha_bot_session_heartbeat(
    p_account_key text, p_session_id uuid
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_updated integer;
begin
    update public.alpha_bot_sessions
       set heartbeat_at = now(), updated_at = now()
     where id = p_session_id and account_key = p_account_key and state = 'running';
    get diagnostics v_updated = row_count;
    return v_updated > 0;
end;
$$;
revoke all on function public.alpha_bot_session_heartbeat(text,uuid) from public, anon, authenticated;
grant execute on function public.alpha_bot_session_heartbeat(text,uuid) to service_role;


create or replace function public.alpha_bot_confirm_stop(
    p_account_key text, p_session_id uuid
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_open_count integer; v_updated integer; v_session_id uuid;
begin
    -- Serialize stop confirmation against reservation creation and purchase
    -- state changes by locking the session before inspecting its trade ledger.
    select s.id into v_session_id
      from public.alpha_bot_sessions s
     where s.id = p_session_id and s.account_key = p_account_key
       and s.state = 'stopping'
     for update;
    if not found then
        return false;
    end if;

    select count(*) into v_open_count
      from public.alpha_bot_trades t
     where t.session_id = p_session_id and t.account_key = p_account_key
       and t.status in ('proposal_approved', 'purchase_pending', 'purchase_unknown', 'open');

    if v_open_count > 0 then
        return false;
    end if;

    update public.alpha_bot_sessions
       set state = 'stopped', stopped_at = now(), updated_at = now(),
           revision = revision + 1
     where id = p_session_id and account_key = p_account_key and state = 'stopping';
    get diagnostics v_updated = row_count;
    if v_updated > 0 then
        insert into public.alpha_bot_session_events(session_id, account_key, event_type, details)
        values (p_session_id, p_account_key, 'stop_confirmed',
                jsonb_build_object('unreconciled_contracts', 0));
        return true;
    end if;
    return false;
end;
$$;
revoke all on function public.alpha_bot_confirm_stop(text,uuid) from public, anon, authenticated;
grant execute on function public.alpha_bot_confirm_stop(text,uuid) to service_role;
