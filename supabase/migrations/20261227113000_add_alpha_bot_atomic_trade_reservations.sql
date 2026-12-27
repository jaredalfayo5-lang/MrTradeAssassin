-- Atomic Alpha Bot reservations and purchase/settlement state transitions.
-- These RPCs reserve risk before a Deriv purchase request can be attempted.
-- They do not call Deriv and do not grant purchase permission.

create or replace function public.alpha_bot_reserve_purchase(
    p_account_key text,
    p_session_id uuid,
    p_idempotency_key text,
    p_symbol text,
    p_contract_type text,
    p_contract_code text,
    p_proposal_id text,
    p_stake numeric,
    p_buy_price numeric,
    p_payout numeric,
    p_expected_value numeric,
    p_currency text,
    p_proposal_expires_at timestamptz,
    p_model_version text,
    p_model_probability numeric,
    p_barrier text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_session public.alpha_bot_sessions%rowtype;
    v_existing public.alpha_bot_trades%rowtype;
    v_trade_id uuid;
begin
    if p_account_key !~ '^[a-f0-9]{64}$'
       or p_idempotency_key !~ '^[A-Za-z0-9:_-]{16,128}$'
       or p_symbol !~ '^[A-Z0-9_]{2,30}$'
       or p_contract_type not in ('rise-fall', 'over-under', 'even-odd', 'matches-differs')
       or p_contract_code not in ('CALL','PUT','DIGITOVER','DIGITUNDER','DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF')
       or p_proposal_id is null or length(p_proposal_id) < 4 or length(p_proposal_id) > 128
       or p_stake is null or p_stake <= 0 or p_buy_price is null or p_buy_price <= 0
       or p_payout is null or p_payout <= p_buy_price
       or p_expected_value is null or p_expected_value <= 0
       or p_currency !~ '^[A-Z]{3,8}$'
       or p_proposal_expires_at is null or p_proposal_expires_at <= now()
       or p_model_version is null or length(p_model_version) < 1 or length(p_model_version) > 128
       or p_model_probability is null or p_model_probability <= 0 or p_model_probability >= 1
       or (p_barrier is not null and p_barrier !~ '^[0-9]$') then
        raise exception 'Invalid Alpha Bot reservation parameters';
    end if;

    select * into v_session
      from public.alpha_bot_sessions s
     where s.id = p_session_id and s.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot session not found';
    end if;

    -- Idempotent retry: return the original reservation only when its core
    -- economic parameters match exactly; never silently reuse a key.
    select * into v_existing
      from public.alpha_bot_trades t
     where t.account_key = p_account_key and t.idempotency_key = p_idempotency_key;
    if found then
        if v_existing.session_id <> p_session_id
           or v_existing.symbol <> p_symbol
           or v_existing.contract_type <> p_contract_type
           or v_existing.contract_code <> p_contract_code
           or v_existing.proposal_id <> p_proposal_id
           or v_existing.stake <> p_stake
           or v_existing.currency <> p_currency
           or (v_existing.metadata->>'model_probability')::numeric is distinct from p_model_probability
           or (v_existing.metadata->>'model_version') is distinct from p_model_version
           or (v_existing.metadata->>'barrier') is distinct from p_barrier then
            raise exception 'Idempotency key already used with different trade parameters';
        end if;
        return jsonb_build_object('created', false, 'trade_id', v_existing.id,
                                  'status', v_existing.status,
                                  'stake_reserved', v_existing.status in
                                    ('proposal_approved', 'purchase_pending', 'purchase_unknown', 'open'));
    end if;

    if v_session.environment <> 'demo' or v_session.state <> 'running'
       or v_session.currency <> p_currency
       or v_session.heartbeat_at is null
       or v_session.heartbeat_at < now() - interval '60 seconds'
       or v_session.heartbeat_at > now() + interval '5 seconds' then
        raise exception 'Alpha Bot session is not trade-ready';
    end if;
    if p_stake > v_session.max_stake
       or v_session.open_exposure + p_stake > v_session.max_combined_exposure then
        raise exception 'Alpha Bot stake or combined exposure limit exceeded';
    end if;
    if v_session.realized_pnl <= -v_session.stop_loss
       or v_session.realized_pnl >= v_session.target_profit then
        raise exception 'Alpha Bot session profit/loss boundary reached';
    end if;

    insert into public.alpha_bot_trades(
        session_id, account_key, idempotency_key, symbol, contract_type,
        contract_code, proposal_id, status, stake, buy_price, payout,
        expected_value, currency, proposal_expires_at, metadata
    ) values (
        p_session_id, p_account_key, p_idempotency_key, p_symbol, p_contract_type,
        p_contract_code, p_proposal_id, 'proposal_approved', p_stake, p_buy_price, p_payout,
        p_expected_value, p_currency, p_proposal_expires_at,
        jsonb_build_object('model_version', p_model_version, 'model_probability', p_model_probability,
                           'barrier', p_barrier, 'reservation_only', true)
    ) returning id into v_trade_id;

    update public.alpha_bot_sessions
       set open_exposure = open_exposure + p_stake,
           revision = revision + 1,
           updated_at = now()
     where id = p_session_id and account_key = p_account_key;

    return jsonb_build_object('created', true, 'trade_id', v_trade_id,
                              'status', 'proposal_approved', 'stake_reserved', true,
                              'execution_authorized', false);
end;
$$;
revoke all on function public.alpha_bot_reserve_purchase(text,uuid,text,text,text,text,text,numeric,numeric,numeric,numeric,text,timestamptz,text,numeric,text)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_reserve_purchase(text,uuid,text,text,text,text,text,numeric,numeric,numeric,numeric,text,timestamptz,text,numeric,text)
    to service_role;




create or replace function public.alpha_bot_refresh_approved_proposal(
    p_account_key text,
    p_trade_id uuid,
    p_new_proposal_id text,
    p_new_buy_price numeric,
    p_new_payout numeric,
    p_new_expiry timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_trade public.alpha_bot_trades%rowtype;
    v_session public.alpha_bot_sessions%rowtype;
    v_session_id uuid;
    v_probability numeric;
    v_ev numeric;
begin
    select t.session_id into v_session_id from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key;
    if not found then
        raise exception 'Alpha Bot reservation not found';
    end if;
    select * into v_session from public.alpha_bot_sessions s
     where s.id = v_session_id and s.account_key = p_account_key for update;
    if not found or v_session.environment <> 'demo' or v_session.state <> 'running'
       or v_session.heartbeat_at is null
       or v_session.heartbeat_at < now() - interval '60 seconds'
       or v_session.heartbeat_at > now() + interval '5 seconds' then
        raise exception 'Alpha Bot session is not trade-ready';
    end if;
    select * into v_trade from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key for update;
    if not found or v_trade.status <> 'proposal_approved' then
        raise exception 'Reservation is not awaiting fresh quote validation';
    end if;
    if p_new_proposal_id is null or length(p_new_proposal_id) < 4 or length(p_new_proposal_id) > 128
       or p_new_buy_price is null or p_new_buy_price <= 0
       or p_new_payout is null or p_new_payout <= p_new_buy_price
       or p_new_expiry is null or p_new_expiry <= now()
       or p_new_buy_price > v_trade.buy_price then
        raise exception 'Fresh quote exceeds approved price or is invalid';
    end if;
    v_probability := (v_trade.metadata->>'model_probability')::numeric;
    if v_probability is null or v_probability <= 0 or v_probability >= 1 then
        raise exception 'Stored model probability is invalid';
    end if;
    v_ev := v_probability * p_new_payout - p_new_buy_price;
    if v_probability < (p_new_buy_price / p_new_payout) + 0.02 or v_ev <= 0 then
        raise exception 'Fresh quote no longer meets the model EV threshold';
    end if;

    update public.alpha_bot_trades
       set proposal_id = p_new_proposal_id,
           buy_price = p_new_buy_price,
           payout = p_new_payout,
           expected_value = v_ev,
           proposal_expires_at = p_new_expiry,
           updated_at = now(),
           metadata = metadata || jsonb_build_object('fresh_quote_validated_at', now())
     where id = p_trade_id;
    return jsonb_build_object('updated', true, 'maximum_price', v_trade.buy_price,
                              'fresh_price', p_new_buy_price, 'expected_value', v_ev);
end;
$$;
revoke all on function public.alpha_bot_refresh_approved_proposal(text,uuid,text,numeric,numeric,timestamptz)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_refresh_approved_proposal(text,uuid,text,numeric,numeric,timestamptz)
    to service_role;

-- A reservation is not a purchase attempt. Only a separate, explicit transition
-- can move it into purchase_pending immediately before a future Deriv buy call.
create or replace function public.alpha_bot_mark_purchase_pending(
    p_account_key text,
    p_trade_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_trade public.alpha_bot_trades%rowtype;
    v_session public.alpha_bot_sessions%rowtype;
    v_session_id uuid;
begin
    select t.session_id into v_session_id
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key;
    if not found then
        raise exception 'Alpha Bot reservation not found';
    end if;
    select * into v_session
      from public.alpha_bot_sessions s
     where s.id = v_session_id and s.account_key = p_account_key
     for update;
    if not found or v_session.state <> 'running'
       or v_session.environment <> 'demo'
       or v_session.heartbeat_at is null
       or v_session.heartbeat_at < now() - interval '60 seconds'
       or v_session.heartbeat_at > now() + interval '5 seconds' then
        raise exception 'Alpha Bot session is not eligible for purchase';
    end if;
    select * into v_trade
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot reservation not found';
    end if;
    if v_trade.status = 'purchase_pending' then
        raise exception 'Purchase submission already claimed; reconcile, never retry';
    end if;
    if v_trade.status <> 'proposal_approved' then
        raise exception 'Reservation is not eligible for purchase transition';
    end if;

    -- Re-check the session-level loss/profit boundary at the final purchase
    -- claim. Another open contract may have settled after this reservation
    -- was approved, so the earlier proposal-time check is not sufficient.
    if v_session.realized_pnl <= -v_session.stop_loss
       or v_session.realized_pnl >= v_session.target_profit then
        raise exception 'Alpha Bot session profit/loss boundary reached';
    end if;

    -- The reservation already contributes to open_exposure. Validate the
    -- reserved stake and aggregate exposure without adding the stake twice.
    if v_trade.stake > v_session.max_stake
       or v_session.open_exposure > v_session.max_combined_exposure then
        raise exception 'Alpha Bot reserved risk exceeds current session limits';
    end if;

    if v_trade.proposal_expires_at is null or v_trade.proposal_expires_at <= now() then
        raise exception 'Proposal has expired';
    end if;

    update public.alpha_bot_trades
       set status = 'purchase_pending', purchase_requested_at = now(), updated_at = now()
     where id = p_trade_id;
    return jsonb_build_object('updated', true, 'status', 'purchase_pending',
                              'purchase_requested_at', now());
end;
$$;
revoke all on function public.alpha_bot_mark_purchase_pending(text,uuid)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_mark_purchase_pending(text,uuid)
    to service_role;


create or replace function public.alpha_bot_release_reservation(
    p_account_key text,
    p_trade_id uuid,
    p_reason text default 'not_submitted'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_trade public.alpha_bot_trades%rowtype;
    v_session_id uuid;
begin
    select t.session_id into v_session_id
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key;
    if not found then
        raise exception 'Alpha Bot reservation not found';
    end if;
    perform 1 from public.alpha_bot_sessions s
     where s.id = v_session_id and s.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot session not found';
    end if;
    select * into v_trade
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot reservation not found';
    end if;
    if v_trade.status = 'cancelled' then
        return jsonb_build_object('updated', false, 'status', 'cancelled', 'idempotent', true);
    end if;
    if v_trade.status <> 'proposal_approved' then
        raise exception 'Only a never-submitted reservation can be released';
    end if;

    update public.alpha_bot_trades
       set status = 'cancelled', settled_at = now(), updated_at = now(),
           metadata = metadata || jsonb_build_object(
             'reservation_released', true,
             'release_reason', left(coalesce(p_reason, 'not_submitted'), 120)
           )
     where id = p_trade_id;
    update public.alpha_bot_sessions
       set open_exposure = greatest(0, open_exposure - v_trade.stake),
           revision = revision + 1, updated_at = now()
     where id = v_trade.session_id and account_key = p_account_key;

    return jsonb_build_object('updated', true, 'status', 'cancelled', 'stake_released', true);
end;
$$;
revoke all on function public.alpha_bot_release_reservation(text,uuid,text)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_release_reservation(text,uuid,text)
    to service_role;

create or replace function public.alpha_bot_record_purchase_outcome(
    p_account_key text,
    p_trade_id uuid,
    p_outcome text,
    p_deriv_contract_id text default null,
    p_buy_price numeric default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_trade public.alpha_bot_trades%rowtype;
    v_session_id uuid;
begin
    if p_account_key !~ '^[a-f0-9]{64}
    if not found then
        raise exception 'Alpha Bot trade reservation not found';
    end if;

    if v_trade.status in ('open', 'purchase_unknown', 'rejected') then
        if v_trade.status = p_outcome
           and (p_outcome <> 'open' or v_trade.deriv_contract_id = p_deriv_contract_id) then
            return jsonb_build_object('updated', false, 'status', v_trade.status,
                                      'trade_id', v_trade.id, 'idempotent', true);
        end if;
        raise exception 'Alpha Bot trade has already advanced to another state';
    end if;
    if v_trade.status <> 'purchase_pending' then
        raise exception 'Alpha Bot trade is not awaiting purchase outcome';
    end if;

    if p_outcome = 'open' then
        if p_deriv_contract_id is null or length(p_deriv_contract_id) < 1
           or length(p_deriv_contract_id) > 128
           or p_buy_price is null or p_buy_price <= 0
           or p_buy_price > v_trade.buy_price then
            raise exception 'Confirmed Deriv contract requires a valid buy price within the approved ceiling';
        end if;
        update public.alpha_bot_trades
           set status = 'open', deriv_contract_id = p_deriv_contract_id,
               buy_price = p_buy_price, purchased_at = now(), updated_at = now()
         where id = p_trade_id;
    elsif p_outcome = 'purchase_unknown' then
        update public.alpha_bot_trades
           set status = 'purchase_unknown', updated_at = now(),
               metadata = metadata || jsonb_build_object('reconciliation_required', true)
         where id = p_trade_id;
        insert into public.alpha_bot_session_events(
            session_id, account_key, event_type, severity, details
        ) values (
            v_trade.session_id, p_account_key, 'reconciliation_required', 'critical',
            jsonb_build_object('trade_id', p_trade_id, 'reason', 'purchase_response_ambiguous')
        );
    else
        update public.alpha_bot_trades
           set status = 'rejected', settled_at = now(), updated_at = now(),
               metadata = metadata || jsonb_build_object('purchase_rejected', true)
         where id = p_trade_id;
        update public.alpha_bot_sessions
           set open_exposure = greatest(0, open_exposure - v_trade.stake),
               revision = revision + 1, updated_at = now()
         where id = v_trade.session_id and account_key = p_account_key;
    end if;

    return jsonb_build_object('updated', true, 'status', p_outcome, 'trade_id', p_trade_id,
                              'stake_reserved', p_outcome <> 'rejected');
end;
$$;
revoke all on function public.alpha_bot_record_purchase_outcome(text,uuid,text,text,numeric)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_record_purchase_outcome(text,uuid,text,text,numeric)
    to service_role;


create or replace function public.alpha_bot_settle_trade(
    p_account_key text,
    p_trade_id uuid,
    p_final_status text,
    p_profit numeric,
    p_deriv_contract_id text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_trade public.alpha_bot_trades%rowtype;
    v_session public.alpha_bot_sessions%rowtype;
    v_session_id uuid;
    v_new_pnl numeric;
    v_new_state text;
begin
    if p_account_key !~ '^[a-f0-9]{64}
    if not found then
        raise exception 'Alpha Bot trade not found';
    end if;
    if v_trade.status in ('won', 'lost', 'sold') then
        if v_trade.status = p_final_status and v_trade.profit = p_profit
           and v_trade.deriv_contract_id = p_deriv_contract_id then
            return jsonb_build_object('updated', false, 'status', v_trade.status,
                                      'idempotent', true);
        end if;
        raise exception 'Conflicting duplicate settlement';
    end if;
    if v_trade.status <> 'open' or v_trade.deriv_contract_id <> p_deriv_contract_id then
        raise exception 'Trade is not an open contract for this Deriv contract ID';
    end if;

    v_new_pnl := v_session.realized_pnl + p_profit;
    v_new_state := v_session.state;
    if v_session.state = 'running'
       and (v_new_pnl <= -v_session.stop_loss or v_new_pnl >= v_session.target_profit) then
        v_new_state := 'paused';
    end if;

    update public.alpha_bot_trades
       set status = p_final_status, profit = p_profit, settled_at = now(),
           last_reconciled_at = now(), updated_at = now()
     where id = p_trade_id;

    update public.alpha_bot_sessions
       set realized_pnl = v_new_pnl,
           open_exposure = greatest(0, open_exposure - v_trade.stake),
           state = v_new_state,
           stop_reason = case when v_new_state = 'paused' and v_session.state = 'running'
                              then 'profit_or_loss_boundary_reached' else stop_reason end,
           revision = revision + 1, updated_at = now()
     where id = v_trade.session_id and account_key = p_account_key;

    if v_new_state = 'paused' and v_session.state = 'running' then
        insert into public.alpha_bot_session_events(
            session_id, account_key, event_type, severity, details
        ) values (
            v_trade.session_id, p_account_key, 'risk_limit_reached', 'critical',
            jsonb_build_object('realized_pnl', v_new_pnl, 'stop_loss', v_session.stop_loss,
                               'target_profit', v_session.target_profit)
        );
    end if;

    return jsonb_build_object('updated', true, 'status', p_final_status,
                              'realized_pnl', v_new_pnl, 'session_state', v_new_state);
end;
$$;
revoke all on function public.alpha_bot_settle_trade(text,uuid,text,numeric,text)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_settle_trade(text,uuid,text,numeric,text)
    to service_role;

       or p_outcome not in ('open', 'purchase_unknown', 'rejected') then
        raise exception 'Invalid Alpha Bot purchase outcome';
    end if;

    -- All ledger transitions lock the parent session before the trade row.
    -- This matches STOP, reservation, release, and purchase-claim lock order.
    select t.session_id into v_session_id
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key;
    if not found then
        raise exception 'Alpha Bot trade reservation not found';
    end if;
    perform 1 from public.alpha_bot_sessions s
     where s.id = v_session_id and s.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot session not found';
    end if;

    select * into v_trade
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot trade reservation not found';
    end if;

    if v_trade.status in ('open', 'purchase_unknown', 'rejected') then
        if v_trade.status = p_outcome
           and (p_outcome <> 'open' or v_trade.deriv_contract_id = p_deriv_contract_id) then
            return jsonb_build_object('updated', false, 'status', v_trade.status,
                                      'trade_id', v_trade.id, 'idempotent', true);
        end if;
        raise exception 'Alpha Bot trade has already advanced to another state';
    end if;
    if v_trade.status <> 'purchase_pending' then
        raise exception 'Alpha Bot trade is not awaiting purchase outcome';
    end if;

    if p_outcome = 'open' then
        if p_deriv_contract_id is null or length(p_deriv_contract_id) < 1
           or length(p_deriv_contract_id) > 128
           or p_buy_price is null or p_buy_price <= 0
           or p_buy_price > v_trade.buy_price then
            raise exception 'Confirmed Deriv contract requires a valid buy price within the approved ceiling';
        end if;
        update public.alpha_bot_trades
           set status = 'open', deriv_contract_id = p_deriv_contract_id,
               buy_price = p_buy_price, purchased_at = now(), updated_at = now()
         where id = p_trade_id;
    elsif p_outcome = 'purchase_unknown' then
        update public.alpha_bot_trades
           set status = 'purchase_unknown', updated_at = now(),
               metadata = metadata || jsonb_build_object('reconciliation_required', true)
         where id = p_trade_id;
        insert into public.alpha_bot_session_events(
            session_id, account_key, event_type, severity, details
        ) values (
            v_trade.session_id, p_account_key, 'reconciliation_required', 'critical',
            jsonb_build_object('trade_id', p_trade_id, 'reason', 'purchase_response_ambiguous')
        );
    else
        update public.alpha_bot_trades
           set status = 'rejected', settled_at = now(), updated_at = now(),
               metadata = metadata || jsonb_build_object('purchase_rejected', true)
         where id = p_trade_id;
        update public.alpha_bot_sessions
           set open_exposure = greatest(0, open_exposure - v_trade.stake),
               revision = revision + 1, updated_at = now()
         where id = v_trade.session_id and account_key = p_account_key;
    end if;

    return jsonb_build_object('updated', true, 'status', p_outcome, 'trade_id', p_trade_id,
                              'stake_reserved', p_outcome <> 'rejected');
end;
$$;
revoke all on function public.alpha_bot_record_purchase_outcome(text,uuid,text,text,numeric)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_record_purchase_outcome(text,uuid,text,text,numeric)
    to service_role;


create or replace function public.alpha_bot_settle_trade(
    p_account_key text,
    p_trade_id uuid,
    p_final_status text,
    p_profit numeric,
    p_deriv_contract_id text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_trade public.alpha_bot_trades%rowtype;
    v_session public.alpha_bot_sessions%rowtype;
    v_new_pnl numeric;
    v_new_state text;
begin
    if p_account_key !~ '^[a-f0-9]{64}$'
       or p_final_status not in ('won', 'lost', 'sold')
       or p_profit is null
       or p_deriv_contract_id is null then
        raise exception 'Invalid Alpha Bot settlement parameters';
    end if;

    select * into v_trade
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot trade not found';
    end if;
    if v_trade.status in ('won', 'lost', 'sold') then
        if v_trade.status = p_final_status and v_trade.profit = p_profit
           and v_trade.deriv_contract_id = p_deriv_contract_id then
            return jsonb_build_object('updated', false, 'status', v_trade.status,
                                      'idempotent', true);
        end if;
        raise exception 'Conflicting duplicate settlement';
    end if;
    if v_trade.status <> 'open' or v_trade.deriv_contract_id <> p_deriv_contract_id then
        raise exception 'Trade is not an open contract for this Deriv contract ID';
    end if;

    select * into v_session
      from public.alpha_bot_sessions s
     where s.id = v_trade.session_id and s.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot session not found';
    end if;

    v_new_pnl := v_session.realized_pnl + p_profit;
    v_new_state := v_session.state;
    if v_session.state = 'running'
       and (v_new_pnl <= -v_session.stop_loss or v_new_pnl >= v_session.target_profit) then
        v_new_state := 'paused';
    end if;

    update public.alpha_bot_trades
       set status = p_final_status, profit = p_profit, settled_at = now(),
           last_reconciled_at = now(), updated_at = now()
     where id = p_trade_id;

    update public.alpha_bot_sessions
       set realized_pnl = v_new_pnl,
           open_exposure = greatest(0, open_exposure - v_trade.stake),
           state = v_new_state,
           stop_reason = case when v_new_state = 'paused' and v_session.state = 'running'
                              then 'profit_or_loss_boundary_reached' else stop_reason end,
           revision = revision + 1, updated_at = now()
     where id = v_trade.session_id and account_key = p_account_key;

    if v_new_state = 'paused' and v_session.state = 'running' then
        insert into public.alpha_bot_session_events(
            session_id, account_key, event_type, severity, details
        ) values (
            v_trade.session_id, p_account_key, 'risk_limit_reached', 'critical',
            jsonb_build_object('realized_pnl', v_new_pnl, 'stop_loss', v_session.stop_loss,
                               'target_profit', v_session.target_profit)
        );
    end if;

    return jsonb_build_object('updated', true, 'status', p_final_status,
                              'realized_pnl', v_new_pnl, 'session_state', v_new_state);
end;
$$;
revoke all on function public.alpha_bot_settle_trade(text,uuid,text,numeric,text)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_settle_trade(text,uuid,text,numeric,text)
    to service_role;

       or p_final_status not in ('won', 'lost', 'sold')
       or p_profit is null
       or p_deriv_contract_id is null then
        raise exception 'Invalid Alpha Bot settlement parameters';
    end if;

    -- Serialize settlement with STOP and purchase claims using one lock order:
    -- parent session first, then its trade row.
    select t.session_id into v_session_id
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key;
    if not found then
        raise exception 'Alpha Bot trade not found';
    end if;
    select * into v_session
      from public.alpha_bot_sessions s
     where s.id = v_session_id and s.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot session not found';
    end if;

    select * into v_trade
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot trade not found';
    end if;
    if v_trade.status in ('won', 'lost', 'sold') then
        if v_trade.status = p_final_status and v_trade.profit = p_profit
           and v_trade.deriv_contract_id = p_deriv_contract_id then
            return jsonb_build_object('updated', false, 'status', v_trade.status,
                                      'idempotent', true);
        end if;
        raise exception 'Conflicting duplicate settlement';
    end if;
    if v_trade.status <> 'open' or v_trade.deriv_contract_id <> p_deriv_contract_id then
        raise exception 'Trade is not an open contract for this Deriv contract ID';
    end if;

    select * into v_session
      from public.alpha_bot_sessions s
     where s.id = v_trade.session_id and s.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot session not found';
    end if;

    v_new_pnl := v_session.realized_pnl + p_profit;
    v_new_state := v_session.state;
    if v_session.state = 'running'
       and (v_new_pnl <= -v_session.stop_loss or v_new_pnl >= v_session.target_profit) then
        v_new_state := 'paused';
    end if;

    update public.alpha_bot_trades
       set status = p_final_status, profit = p_profit, settled_at = now(),
           last_reconciled_at = now(), updated_at = now()
     where id = p_trade_id;

    update public.alpha_bot_sessions
       set realized_pnl = v_new_pnl,
           open_exposure = greatest(0, open_exposure - v_trade.stake),
           state = v_new_state,
           stop_reason = case when v_new_state = 'paused' and v_session.state = 'running'
                              then 'profit_or_loss_boundary_reached' else stop_reason end,
           revision = revision + 1, updated_at = now()
     where id = v_trade.session_id and account_key = p_account_key;

    if v_new_state = 'paused' and v_session.state = 'running' then
        insert into public.alpha_bot_session_events(
            session_id, account_key, event_type, severity, details
        ) values (
            v_trade.session_id, p_account_key, 'risk_limit_reached', 'critical',
            jsonb_build_object('realized_pnl', v_new_pnl, 'stop_loss', v_session.stop_loss,
                               'target_profit', v_session.target_profit)
        );
    end if;

    return jsonb_build_object('updated', true, 'status', p_final_status,
                              'realized_pnl', v_new_pnl, 'session_state', v_new_state);
end;
$$;
revoke all on function public.alpha_bot_settle_trade(text,uuid,text,numeric,text)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_settle_trade(text,uuid,text,numeric,text)
    to service_role;

       or p_outcome not in ('open', 'purchase_unknown', 'rejected') then
        raise exception 'Invalid Alpha Bot purchase outcome';
    end if;

    -- All ledger transitions lock the parent session before the trade row.
    -- This matches STOP, reservation, release, and purchase-claim lock order.
    select t.session_id into v_session_id
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key;
    if not found then
        raise exception 'Alpha Bot trade reservation not found';
    end if;
    perform 1 from public.alpha_bot_sessions s
     where s.id = v_session_id and s.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot session not found';
    end if;

    select * into v_trade
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot trade reservation not found';
    end if;

    if v_trade.status in ('open', 'purchase_unknown', 'rejected') then
        if v_trade.status = p_outcome
           and (p_outcome <> 'open' or v_trade.deriv_contract_id = p_deriv_contract_id) then
            return jsonb_build_object('updated', false, 'status', v_trade.status,
                                      'trade_id', v_trade.id, 'idempotent', true);
        end if;
        raise exception 'Alpha Bot trade has already advanced to another state';
    end if;
    if v_trade.status <> 'purchase_pending' then
        raise exception 'Alpha Bot trade is not awaiting purchase outcome';
    end if;

    if p_outcome = 'open' then
        if p_deriv_contract_id is null or length(p_deriv_contract_id) < 1
           or length(p_deriv_contract_id) > 128
           or p_buy_price is null or p_buy_price <= 0
           or p_buy_price > v_trade.buy_price then
            raise exception 'Confirmed Deriv contract requires a valid buy price within the approved ceiling';
        end if;
        update public.alpha_bot_trades
           set status = 'open', deriv_contract_id = p_deriv_contract_id,
               buy_price = p_buy_price, purchased_at = now(), updated_at = now()
         where id = p_trade_id;
    elsif p_outcome = 'purchase_unknown' then
        update public.alpha_bot_trades
           set status = 'purchase_unknown', updated_at = now(),
               metadata = metadata || jsonb_build_object('reconciliation_required', true)
         where id = p_trade_id;
        insert into public.alpha_bot_session_events(
            session_id, account_key, event_type, severity, details
        ) values (
            v_trade.session_id, p_account_key, 'reconciliation_required', 'critical',
            jsonb_build_object('trade_id', p_trade_id, 'reason', 'purchase_response_ambiguous')
        );
    else
        update public.alpha_bot_trades
           set status = 'rejected', settled_at = now(), updated_at = now(),
               metadata = metadata || jsonb_build_object('purchase_rejected', true)
         where id = p_trade_id;
        update public.alpha_bot_sessions
           set open_exposure = greatest(0, open_exposure - v_trade.stake),
               revision = revision + 1, updated_at = now()
         where id = v_trade.session_id and account_key = p_account_key;
    end if;

    return jsonb_build_object('updated', true, 'status', p_outcome, 'trade_id', p_trade_id,
                              'stake_reserved', p_outcome <> 'rejected');
end;
$$;
revoke all on function public.alpha_bot_record_purchase_outcome(text,uuid,text,text,numeric)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_record_purchase_outcome(text,uuid,text,text,numeric)
    to service_role;


create or replace function public.alpha_bot_settle_trade(
    p_account_key text,
    p_trade_id uuid,
    p_final_status text,
    p_profit numeric,
    p_deriv_contract_id text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_trade public.alpha_bot_trades%rowtype;
    v_session public.alpha_bot_sessions%rowtype;
    v_new_pnl numeric;
    v_new_state text;
begin
    if p_account_key !~ '^[a-f0-9]{64}$'
       or p_final_status not in ('won', 'lost', 'sold')
       or p_profit is null
       or p_deriv_contract_id is null then
        raise exception 'Invalid Alpha Bot settlement parameters';
    end if;

    select * into v_trade
      from public.alpha_bot_trades t
     where t.id = p_trade_id and t.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot trade not found';
    end if;
    if v_trade.status in ('won', 'lost', 'sold') then
        if v_trade.status = p_final_status and v_trade.profit = p_profit
           and v_trade.deriv_contract_id = p_deriv_contract_id then
            return jsonb_build_object('updated', false, 'status', v_trade.status,
                                      'idempotent', true);
        end if;
        raise exception 'Conflicting duplicate settlement';
    end if;
    if v_trade.status <> 'open' or v_trade.deriv_contract_id <> p_deriv_contract_id then
        raise exception 'Trade is not an open contract for this Deriv contract ID';
    end if;

    select * into v_session
      from public.alpha_bot_sessions s
     where s.id = v_trade.session_id and s.account_key = p_account_key
     for update;
    if not found then
        raise exception 'Alpha Bot session not found';
    end if;

    v_new_pnl := v_session.realized_pnl + p_profit;
    v_new_state := v_session.state;
    if v_session.state = 'running'
       and (v_new_pnl <= -v_session.stop_loss or v_new_pnl >= v_session.target_profit) then
        v_new_state := 'paused';
    end if;

    update public.alpha_bot_trades
       set status = p_final_status, profit = p_profit, settled_at = now(),
           last_reconciled_at = now(), updated_at = now()
     where id = p_trade_id;

    update public.alpha_bot_sessions
       set realized_pnl = v_new_pnl,
           open_exposure = greatest(0, open_exposure - v_trade.stake),
           state = v_new_state,
           stop_reason = case when v_new_state = 'paused' and v_session.state = 'running'
                              then 'profit_or_loss_boundary_reached' else stop_reason end,
           revision = revision + 1, updated_at = now()
     where id = v_trade.session_id and account_key = p_account_key;

    if v_new_state = 'paused' and v_session.state = 'running' then
        insert into public.alpha_bot_session_events(
            session_id, account_key, event_type, severity, details
        ) values (
            v_trade.session_id, p_account_key, 'risk_limit_reached', 'critical',
            jsonb_build_object('realized_pnl', v_new_pnl, 'stop_loss', v_session.stop_loss,
                               'target_profit', v_session.target_profit)
        );
    end if;

    return jsonb_build_object('updated', true, 'status', p_final_status,
                              'realized_pnl', v_new_pnl, 'session_state', v_new_state);
end;
$$;
revoke all on function public.alpha_bot_settle_trade(text,uuid,text,numeric,text)
    from public, anon, authenticated;
grant execute on function public.alpha_bot_settle_trade(text,uuid,text,numeric,text)
    to service_role;
