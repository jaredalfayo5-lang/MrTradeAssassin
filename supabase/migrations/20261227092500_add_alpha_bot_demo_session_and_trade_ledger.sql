-- Alpha Bot's durable demo-only session, exposure and trade-history ledger.
-- This migration creates storage only. It does not enable Deriv purchases.
-- All writes are reserved for trusted server-side service-role code.

create table if not exists public.alpha_bot_sessions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    deriv_account_hash text not null,
    environment text not null default 'demo' check (environment = 'demo'),
    state text not null default 'idle'
        check (state in ('idle', 'running', 'paused', 'stopping', 'stopped')),
    currency text not null check (char_length(currency) between 3 and 8),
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
    constraint alpha_bot_stake_within_exposure
        check (max_stake <= max_combined_exposure),
    constraint alpha_bot_stopped_timestamp
        check (state not in ('stopped', 'idle') or stopped_at is not null or started_at is null)
);

create unique index if not exists alpha_bot_one_active_session_per_user
    on public.alpha_bot_sessions(user_id)
    where state in ('running', 'paused', 'stopping') and archived_at is null;

create index if not exists alpha_bot_sessions_user_recent_idx
    on public.alpha_bot_sessions(user_id, created_at desc);

create table if not exists public.alpha_bot_trades (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.alpha_bot_sessions(id) on delete restrict,
    user_id uuid not null references auth.users(id) on delete cascade,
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
    currency text not null check (char_length(currency) between 3 and 8),
    proposal_expires_at timestamptz,
    purchase_requested_at timestamptz,
    purchased_at timestamptz,
    settled_at timestamptz,
    last_reconciled_at timestamptz,
    archive_batch_id uuid,
    archived_at timestamptz,
    metadata jsonb not null default '{}'::jsonb
        check (jsonb_typeof(metadata) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint alpha_bot_trade_idempotency_unique unique(user_id, idempotency_key),
    constraint alpha_bot_deriv_contract_unique unique(deriv_contract_id)
);

create index if not exists alpha_bot_trades_session_recent_idx
    on public.alpha_bot_trades(session_id, created_at desc);
create index if not exists alpha_bot_trades_user_recent_idx
    on public.alpha_bot_trades(user_id, created_at desc);
create index if not exists alpha_bot_trades_reconciliation_idx
    on public.alpha_bot_trades(status, last_reconciled_at)
    where status in ('purchase_pending', 'purchase_unknown', 'open');

create table if not exists public.alpha_bot_session_events (
    id bigint generated always as identity primary key,
    session_id uuid not null references public.alpha_bot_sessions(id) on delete restrict,
    user_id uuid not null references auth.users(id) on delete cascade,
    event_type text not null
        check (event_type in ('session_started', 'session_paused', 'session_resumed',
                              'stop_requested', 'stop_confirmed', 'risk_limit_reached',
                              'connection_lost', 'connection_restored', 'trade_archived',
                              'reconciliation_required', 'safety_block')),
    severity text not null default 'info'
        check (severity in ('info', 'warning', 'critical')),
    details jsonb not null default '{}'::jsonb
        check (jsonb_typeof(details) = 'object'),
    created_at timestamptz not null default now()
);

create index if not exists alpha_bot_session_events_recent_idx
    on public.alpha_bot_session_events(session_id, created_at desc);

alter table public.alpha_bot_sessions enable row level security;
alter table public.alpha_bot_trades enable row level security;
alter table public.alpha_bot_session_events enable row level security;

-- Users may read only their own session, trade and event history.
-- No authenticated/anon write policies are created: server-side code owns writes.
drop policy if exists alpha_bot_sessions_select_own on public.alpha_bot_sessions;
create policy alpha_bot_sessions_select_own
    on public.alpha_bot_sessions for select to authenticated
    using ((select auth.uid()) = user_id);

drop policy if exists alpha_bot_trades_select_own on public.alpha_bot_trades;
create policy alpha_bot_trades_select_own
    on public.alpha_bot_trades for select to authenticated
    using ((select auth.uid()) = user_id);

drop policy if exists alpha_bot_session_events_select_own on public.alpha_bot_session_events;
create policy alpha_bot_session_events_select_own
    on public.alpha_bot_session_events for select to authenticated
    using ((select auth.uid()) = user_id);

revoke all on public.alpha_bot_sessions from anon, authenticated;
revoke all on public.alpha_bot_trades from anon, authenticated;
revoke all on public.alpha_bot_session_events from anon, authenticated;
grant select on public.alpha_bot_sessions to authenticated;
grant select on public.alpha_bot_trades to authenticated;
grant select on public.alpha_bot_session_events to authenticated;
grant all on public.alpha_bot_sessions to service_role;
grant all on public.alpha_bot_trades to service_role;
grant select, insert on public.alpha_bot_session_events to service_role;
grant usage, select on sequence public.alpha_bot_session_events_id_seq to service_role;

comment on table public.alpha_bot_sessions is
    'Persistent Alpha Bot sessions. Demo-only by database constraint; trusted server-side writes only.';
comment on column public.alpha_bot_sessions.deriv_account_hash is
    'Server-generated HMAC pseudonym; never store a raw Deriv login ID or token here.';
comment on table public.alpha_bot_trades is
    'Idempotent Alpha Bot trade ledger including ambiguous-purchase reconciliation and archive state.';
comment on table public.alpha_bot_session_events is
    'Append-only Alpha Bot safety and session lifecycle audit history.';


-- Enforce append-only semantics for safety events, including privileged callers.
create schema if not exists alpha_private;
revoke all on schema alpha_private from public, anon, authenticated;
grant usage on schema alpha_private to service_role;

create or replace function alpha_private.reject_alpha_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    raise exception 'Alpha Bot session events are append-only';
end;
$$;
revoke all on function alpha_private.reject_alpha_event_mutation() from public, anon, authenticated;
grant execute on function alpha_private.reject_alpha_event_mutation() to service_role;

drop trigger if exists alpha_bot_session_events_append_only
    on public.alpha_bot_session_events;
create trigger alpha_bot_session_events_append_only
    before update or delete on public.alpha_bot_session_events
    for each row execute function alpha_private.reject_alpha_event_mutation();

revoke all on public.alpha_bot_session_events from service_role;
grant select, insert on public.alpha_bot_session_events to service_role;
