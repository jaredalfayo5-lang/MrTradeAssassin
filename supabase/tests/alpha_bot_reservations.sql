-- Transactional behavior tests for Alpha Bot reservations and STOP handling.
-- Run only against the disposable PostgreSQL CI database.
begin;

do $$
declare
    v_account_key text := repeat('a', 64);
    v_session_id uuid;
    v_trade_id uuid;
    v_result jsonb;
    v_state text;
    v_status text;
    v_exposure numeric;
    v_confirmed boolean;
begin
    -- STOP must cancel and release a proposal that has never been submitted.
    insert into public.alpha_bot_sessions(
        account_key, environment, state, currency, stop_loss, target_profit,
        max_stake, max_combined_exposure, heartbeat_at
    ) values (
        v_account_key, 'demo', 'running', 'USD', 4, 20, 10, 30, now()
    ) returning id into v_session_id;

    v_result := public.alpha_bot_reserve_purchase(
        v_account_key, v_session_id, 'alpha-test-stop-0001', 'R_10',
        'rise-fall', 'CALL', 'proposal-test-stop-0001', 5, 5, 9, 2.2,
        'USD', now() + interval '2 minutes', 'test-model-v1', 0.8, null
    );
    v_trade_id := (v_result->>'trade_id')::uuid;

    select open_exposure into v_exposure from public.alpha_bot_sessions where id = v_session_id;
    if v_exposure <> 5 then raise exception 'Reservation did not increase exposure'; end if;

    v_confirmed := public.alpha_bot_request_stop(v_account_key, v_session_id, 'ci_test');
    if not v_confirmed then raise exception 'STOP request was not accepted'; end if;

    select state, open_exposure into v_state, v_exposure
      from public.alpha_bot_sessions where id = v_session_id;
    select status into v_status from public.alpha_bot_trades where id = v_trade_id;
    if v_state <> 'stopping' or v_status <> 'cancelled' or v_exposure <> 0 then
        raise exception 'STOP did not cancel/release an unsubmitted reservation';
    end if;
    if not public.alpha_bot_confirm_stop(v_account_key, v_session_id) then
        raise exception 'STOP did not confirm after unsubmitted reservation release';
    end if;

    -- Use a separate account key so each scenario independently exercises
    -- the one-active-session-per-account constraint.
    v_account_key := repeat('b', 64);

    -- A reservation must not bypass a session loss limit reached after
    -- proposal approval but before the final purchase claim.
    insert into public.alpha_bot_sessions(
        account_key, environment, state, currency, stop_loss, target_profit,
        max_stake, max_combined_exposure, heartbeat_at
    ) values (
        v_account_key, 'demo', 'running', 'USD', 4, 20, 10, 30, now()
    ) returning id into v_session_id;

    v_result := public.alpha_bot_reserve_purchase(
        v_account_key, v_session_id, 'alpha-test-risk-recheck-0001', 'R_10',
        'rise-fall', 'CALL', 'proposal-test-risk-recheck-0001', 5, 5, 9, 2.2,
        'USD', now() + interval '2 minutes', 'test-model-v1', 0.8, null
    );
    v_trade_id := (v_result->>'trade_id')::uuid;

    update public.alpha_bot_sessions
       set realized_pnl = -4
     where id = v_session_id;

    begin
        perform public.alpha_bot_mark_purchase_pending(v_account_key, v_trade_id);
        raise exception 'Purchase claim bypassed the newly reached stop-loss';
    exception
        when others then
            if sqlerrm not like '%profit/loss boundary reached%' then
                raise;
            end if;
    end;

    select status into v_status from public.alpha_bot_trades where id = v_trade_id;
    if v_status <> 'proposal_approved' then
        raise exception 'Blocked purchase claim unexpectedly changed reservation state';
    end if;

    -- Isolate the pending-purchase STOP scenario from the previous session.
    v_account_key := repeat('c', 64);

    -- STOP must retain a purchase already claimed for submission until its
    -- outcome is reconciled; it must not cancel an in-flight purchase.
    insert into public.alpha_bot_sessions(
        account_key, environment, state, currency, stop_loss, target_profit,
        max_stake, max_combined_exposure, heartbeat_at
    ) values (
        v_account_key, 'demo', 'running', 'USD', 4, 20, 10, 30, now()
    ) returning id into v_session_id;

    v_result := public.alpha_bot_reserve_purchase(
        v_account_key, v_session_id, 'alpha-test-stop-0002', 'R_10',
        'rise-fall', 'CALL', 'proposal-test-stop-0002', 5, 5, 9, 2.2,
        'USD', now() + interval '2 minutes', 'test-model-v1', 0.8, null
    );
    v_trade_id := (v_result->>'trade_id')::uuid;
    perform public.alpha_bot_mark_purchase_pending(v_account_key, v_trade_id);

    v_confirmed := public.alpha_bot_request_stop(v_account_key, v_session_id, 'ci_test');
    if not v_confirmed then raise exception 'STOP request failed for pending purchase'; end if;
    if public.alpha_bot_confirm_stop(v_account_key, v_session_id) then
        raise exception 'STOP confirmed while purchase outcome was pending';
    end if;

    perform public.alpha_bot_record_purchase_outcome(
        v_account_key, v_trade_id, 'rejected', null, null
    );
    if not public.alpha_bot_confirm_stop(v_account_key, v_session_id) then
        raise exception 'STOP did not confirm after definitive purchase rejection';
    end if;

    -- Isolate the settlement-triggered risk-stop scenario as well.
    v_account_key := repeat('d', 64);

    -- A settled loss crossing the user stop-loss must pause the session and
    -- release exposure; an explicit STOP can then close the paused session.
    insert into public.alpha_bot_sessions(
        account_key, environment, state, currency, stop_loss, target_profit,
        max_stake, max_combined_exposure, heartbeat_at
    ) values (
        v_account_key, 'demo', 'running', 'USD', 4, 20, 10, 30, now()
    ) returning id into v_session_id;

    v_result := public.alpha_bot_reserve_purchase(
        v_account_key, v_session_id, 'alpha-test-stop-0003', 'R_10',
        'rise-fall', 'CALL', 'proposal-test-stop-0003', 5, 5, 9, 2.2,
        'USD', now() + interval '2 minutes', 'test-model-v1', 0.8, null
    );
    v_trade_id := (v_result->>'trade_id')::uuid;
    perform public.alpha_bot_mark_purchase_pending(v_account_key, v_trade_id);
    perform public.alpha_bot_record_purchase_outcome(
        v_account_key, v_trade_id, 'open', '900000001', 5
    );
    perform public.alpha_bot_settle_trade(
        v_account_key, v_trade_id, 'lost', -5, '900000001'
    );

    select state, open_exposure into v_state, v_exposure
      from public.alpha_bot_sessions where id = v_session_id;
    if v_state <> 'paused' or v_exposure <> 0 then
        raise exception 'Loss settlement did not pause session and release exposure';
    end if;
    if not public.alpha_bot_request_stop(v_account_key, v_session_id, 'ci_test') then
        raise exception 'STOP request failed for paused session';
    end if;
    if not public.alpha_bot_confirm_stop(v_account_key, v_session_id) then
        raise exception 'STOP did not confirm after settled contract';
    end if;
end;
$$;


-- Guard the global lock order in the two transitions that previously locked
-- the child trade before the parent session. Ignore the preliminary, unlocked
-- session-id lookup; assert the actual FOR UPDATE lock statements are ordered.
do $$ 
declare
    v_definition text;
    v_session_lock integer;
    v_trade_lock integer;
begin
    v_definition := pg_get_functiondef(
        'public.alpha_bot_record_purchase_outcome(text,uuid,text,text,numeric)'::regprocedure
    );
    v_session_lock := strpos(v_definition, 'perform 1 from public.alpha_bot_sessions');
    v_trade_lock := strpos(v_definition, 'select * into v_trade');
    if v_session_lock = 0 or v_trade_lock = 0 or v_session_lock >= v_trade_lock
       or strpos(substr(v_definition, v_session_lock), 'for update') = 0
       or strpos(substr(v_definition, v_trade_lock), 'for update') = 0 then
        raise exception 'Purchase outcome must lock session before trade';
    end if;

    v_definition := pg_get_functiondef(
        'public.alpha_bot_settle_trade(text,uuid,text,numeric,text)'::regprocedure
    );
    v_session_lock := strpos(v_definition, 'select * into v_session');
    v_trade_lock := strpos(v_definition, 'select * into v_trade');
    if v_session_lock = 0 or v_trade_lock = 0 or v_session_lock >= v_trade_lock
       or strpos(substr(v_definition, v_session_lock), 'for update') = 0
       or strpos(substr(v_definition, v_trade_lock), 'for update') = 0 then
        raise exception 'Settlement must lock session before trade';
    end if;
end;
$$;


-- The execution kill-switch release path must free an unsubmitted reservation
-- exactly once, while refusing to release a purchase already claimed for submit.
do $$
declare
    v_account_key text := repeat('e', 64);
    v_session_id uuid;
    v_trade_id uuid;
    v_result jsonb;
    v_exposure numeric;
    v_status text;
begin
    insert into public.alpha_bot_sessions(
        account_key, environment, state, currency, stop_loss, target_profit,
        max_stake, max_combined_exposure, heartbeat_at
    ) values (
        v_account_key, 'demo', 'running', 'USD', 4, 20, 10, 30, now()
    ) returning id into v_session_id;

    v_result := public.alpha_bot_reserve_purchase(
        v_account_key, v_session_id, 'alpha-test-release-0001', 'R_10',
        'rise-fall', 'CALL', 'proposal-test-release-0001', 5, 5, 9, 2.2,
        'USD', now() + interval '2 minutes', 'test-model-v1', 0.8, null
    );
    v_trade_id := (v_result->>'trade_id')::uuid;

    v_result := public.alpha_bot_release_reservation(
        v_account_key, v_trade_id, 'demo_execution_disabled'
    );
    if v_result->>'updated' <> 'true'
       or v_result->>'status' <> 'cancelled'
       or v_result->>'stake_released' <> 'true' then
        raise exception 'Kill-switch release did not confirm cancellation and exposure release';
    end if;

    v_result := public.alpha_bot_release_reservation(
        v_account_key, v_trade_id, 'duplicate_release_check'
    );
    if v_result->>'updated' <> 'false'
       or v_result->>'status' <> 'cancelled'
       or v_result->>'idempotent' <> 'true' then
        raise exception 'Repeated reservation release was not safely idempotent';
    end if;

    select open_exposure into v_exposure
      from public.alpha_bot_sessions where id = v_session_id;
    select status into v_status
      from public.alpha_bot_trades where id = v_trade_id;
    if v_exposure <> 0 or v_status <> 'cancelled' then
        raise exception 'Released reservation left exposure or an incorrect trade state';
    end if;

    -- A claimed purchase cannot be released by the kill-switch path: its
    -- external outcome may be ambiguous and must remain reconciliation-only.
    v_account_key := repeat('f', 64);
    insert into public.alpha_bot_sessions(
        account_key, environment, state, currency, stop_loss, target_profit,
        max_stake, max_combined_exposure, heartbeat_at
    ) values (
        v_account_key, 'demo', 'running', 'USD', 4, 20, 10, 30, now()
    ) returning id into v_session_id;

    v_result := public.alpha_bot_reserve_purchase(
        v_account_key, v_session_id, 'alpha-test-release-0002', 'R_10',
        'rise-fall', 'CALL', 'proposal-test-release-0002', 5, 5, 9, 2.2,
        'USD', now() + interval '2 minutes', 'test-model-v1', 0.8, null
    );
    v_trade_id := (v_result->>'trade_id')::uuid;
    perform public.alpha_bot_mark_purchase_pending(v_account_key, v_trade_id);

    begin
        perform public.alpha_bot_release_reservation(
            v_account_key, v_trade_id, 'must_not_release_pending_purchase'
        );
        raise exception 'Release incorrectly accepted a purchase_pending trade';
    exception
        when others then
            if sqlerrm not like '%Only a never-submitted reservation can be released%' then
                raise;
            end if;
    end;

    select status into v_status
      from public.alpha_bot_trades where id = v_trade_id;
    if v_status <> 'purchase_pending' then
        raise exception 'Blocked release unexpectedly changed pending purchase state';
    end if;

    perform public.alpha_bot_record_purchase_outcome(
        v_account_key, v_trade_id, 'rejected', null, null
    );
end;
$$;


-- An idempotency key is bound to the complete quote economics, not merely
-- the symbol/stake. A replay may return the original reservation only when
-- price, payout, expected value, expiry and model identity are unchanged.
do $idempotency$
declare
    v_account_key text := repeat('1', 64);
    v_session_id uuid;
    v_trade_id uuid;
    v_replay_id uuid;
    v_expiry timestamptz := now() + interval '2 minutes';
    v_first jsonb;
    v_replay jsonb;
begin
    insert into public.alpha_bot_sessions(
        account_key, environment, state, currency, stop_loss, target_profit,
        max_stake, max_combined_exposure, heartbeat_at
    ) values (
        v_account_key, 'demo', 'running', 'USD', 10, 20, 2, 10, now()
    ) returning id into v_session_id;

    v_first := public.alpha_bot_reserve_purchase(
        v_account_key, v_session_id, 'alpha-idempotency-full-quote-0001', 'R_10',
        'rise-fall', 'CALL', 'proposal-idempotency-0001', 2, 2, 3, 0.4,
        'USD', v_expiry, 'test-model-v1', 0.8, null
    );
    v_trade_id := (v_first->>'trade_id')::uuid;

    v_replay := public.alpha_bot_reserve_purchase(
        v_account_key, v_session_id, 'alpha-idempotency-full-quote-0001', 'R_10',
        'rise-fall', 'CALL', 'proposal-idempotency-0001', 2, 2, 3, 0.4,
        'USD', v_expiry, 'test-model-v1', 0.8, null
    );
    v_replay_id := (v_replay->>'trade_id')::uuid;
    if v_replay_id <> v_trade_id
       or v_replay->>'created' <> 'false'
       or v_replay->>'execution_authorized' <> 'false' then
        raise exception 'Exact idempotent replay did not return the original non-authorized reservation';
    end if;

    begin
        perform public.alpha_bot_reserve_purchase(
            v_account_key, v_session_id, 'alpha-idempotency-full-quote-0001', 'R_10',
            'rise-fall', 'CALL', 'proposal-idempotency-0001', 2, 2.1, 3, 0.4,
            'USD', v_expiry, 'test-model-v1', 0.8, null
        );
        raise exception 'Idempotency key accepted a changed buy price';
    exception when others then
        if sqlerrm not like '%Idempotency key already used with different trade parameters%' then
            raise;
        end if;
    end;

    begin
        perform public.alpha_bot_reserve_purchase(
            v_account_key, v_session_id, 'alpha-idempotency-full-quote-0001', 'R_10',
            'rise-fall', 'CALL', 'proposal-idempotency-0001', 2, 2, 3.1, 0.4,
            'USD', v_expiry, 'test-model-v1', 0.8, null
        );
        raise exception 'Idempotency key accepted a changed payout';
    exception when others then
        if sqlerrm not like '%Idempotency key already used with different trade parameters%' then
            raise;
        end if;
    end;

    begin
        perform public.alpha_bot_reserve_purchase(
            v_account_key, v_session_id, 'alpha-idempotency-full-quote-0001', 'R_10',
            'rise-fall', 'CALL', 'proposal-idempotency-0001', 2, 2, 3, 0.5,
            'USD', v_expiry, 'test-model-v1', 0.8, null
        );
        raise exception 'Idempotency key accepted a changed expected value';
    exception when others then
        if sqlerrm not like '%Idempotency key already used with different trade parameters%' then
            raise;
        end if;
    end;

    begin
        perform public.alpha_bot_reserve_purchase(
            v_account_key, v_session_id, 'alpha-idempotency-full-quote-0001', 'R_10',
            'rise-fall', 'CALL', 'proposal-idempotency-0001', 2, 2, 3, 0.4,
            'USD', v_expiry + interval '1 second', 'test-model-v1', 0.8, null
        );
        raise exception 'Idempotency key accepted a changed proposal expiry';
    exception when others then
        if sqlerrm not like '%Idempotency key already used with different trade parameters%' then
            raise;
        end if;
    end;
end;
$idempotency$;



-- Ambiguous purchase outcomes are reconciliation-only: they retain exposure,
-- cannot be released or retried, and STOP cannot finish until settlement.
do $ambiguous_reconciliation$
declare
    v_account_key text := repeat('7', 64);
    v_session_id uuid;
    v_trade_id uuid;
    v_result jsonb;
    v_replay jsonb;
    v_exposure numeric;
    v_state text;
    v_status text;
begin
    insert into public.alpha_bot_sessions(
        account_key, environment, state, currency, stop_loss, target_profit,
        max_stake, max_combined_exposure, heartbeat_at
    ) values (
        v_account_key, 'demo', 'running', 'USD', 20, 30, 10, 20, now()
    ) returning id into v_session_id;

    v_result := public.alpha_bot_reserve_purchase(
        v_account_key, v_session_id, 'alpha-ambiguous-outcome-0001', 'R_10',
        'rise-fall', 'CALL', 'proposal-ambiguous-0001', 5, 5, 9, 2.2,
        'USD', now() + interval '2 minutes', 'test-model-v1', 0.8, null
    );
    v_trade_id := (v_result->>'trade_id')::uuid;
    perform public.alpha_bot_mark_purchase_pending(v_account_key, v_trade_id);

    v_result := public.alpha_bot_record_purchase_outcome(
        v_account_key, v_trade_id, 'purchase_unknown', null, null
    );
    if v_result->>'status' <> 'purchase_unknown'
       or v_result->>'stake_reserved' <> 'true' then
        raise exception 'Ambiguous purchase did not retain its reservation';
    end if;

    v_replay := public.alpha_bot_record_purchase_outcome(
        v_account_key, v_trade_id, 'purchase_unknown', null, null
    );
    if v_replay->>'updated' <> 'false'
       or v_replay->>'idempotent' <> 'true' then
        raise exception 'Repeated ambiguous outcome was not idempotent';
    end if;

    begin
        perform public.alpha_bot_record_purchase_outcome(
            v_account_key, v_trade_id, 'rejected', null, null
        );
        raise exception 'Ambiguous purchase was incorrectly converted to rejected';
    exception when others then
        if sqlerrm not like '%already advanced to another state%' then raise; end if;
    end;

    begin
        perform public.alpha_bot_mark_purchase_pending(v_account_key, v_trade_id);
        raise exception 'Ambiguous purchase was incorrectly eligible for another buy attempt';
    exception when others then
        if sqlerrm not like '%not eligible for purchase transition%' then
            if sqlerrm not like '%already claimed%' then raise; end if;
        end if;
    end;

    begin
        perform public.alpha_bot_release_reservation(
            v_account_key, v_trade_id, 'ambiguous_must_remain_reserved'
        );
        raise exception 'Ambiguous purchase was incorrectly released';
    exception when others then
        if sqlerrm not like '%Only a never-submitted reservation can be released%' then
            raise;
        end if;
    end;

    if not public.alpha_bot_request_stop(v_account_key, v_session_id, 'ci_ambiguous_test') then
        raise exception 'STOP request failed during ambiguous purchase';
    end if;
    if public.alpha_bot_confirm_stop(v_account_key, v_session_id) then
        raise exception 'STOP confirmed before ambiguous purchase reconciliation';
    end if;

    select open_exposure, state into v_exposure, v_state
      from public.alpha_bot_sessions where id = v_session_id;
    if v_exposure <> 5 or v_state <> 'stopping' then
        raise exception 'Ambiguous purchase did not preserve exposure during STOP';
    end if;

    -- A later authoritative reconciliation may identify the accepted contract.
    v_result := public.alpha_bot_record_purchase_outcome(
        v_account_key, v_trade_id, 'open', '900000777', 5
    );
    if v_result->>'status' <> 'open' then
        raise exception 'Authoritative contract recovery did not open the trade';
    end if;

    perform public.alpha_bot_settle_trade(
        v_account_key, v_trade_id, 'won', 2, '900000777'
    );
    v_replay := public.alpha_bot_settle_trade(
        v_account_key, v_trade_id, 'won', 2, '900000777'
    );
    if v_replay->>'updated' <> 'false'
       or v_replay->>'idempotent' <> 'true' then
        raise exception 'Repeated contract settlement was not idempotent';
    end if;

    select open_exposure, state into v_exposure, v_state
      from public.alpha_bot_sessions where id = v_session_id;
    select status into v_status
      from public.alpha_bot_trades where id = v_trade_id;
    if v_exposure <> 0 or v_state <> 'stopping' or v_status <> 'won' then
        raise exception 'Late settlement after STOP did not release exposure exactly once';
    end if;
    if not public.alpha_bot_confirm_stop(v_account_key, v_session_id) then
        raise exception 'STOP did not complete after ambiguous trade settlement';
    end if;
end;
$ambiguous_reconciliation$;


-- Recovery from an ambiguous buy must reject incomplete or over-ceiling
-- Deriv evidence without releasing exposure or changing the unknown state.
do $recovery_validation$
declare
    v_account_key text := repeat('8', 64);
    v_session_id uuid;
    v_trade_id uuid;
    v_result jsonb;
    v_status text;
    v_exposure numeric;
begin
    insert into public.alpha_bot_sessions(
        account_key, environment, state, currency, stop_loss, target_profit,
        max_stake, max_combined_exposure, heartbeat_at
    ) values (
        v_account_key, 'demo', 'running', 'USD', 20, 30, 10, 20, now()
    ) returning id into v_session_id;

    v_result := public.alpha_bot_reserve_purchase(
        v_account_key, v_session_id, 'alpha-recovery-validation-0001', 'R_10',
        'rise-fall', 'CALL', 'proposal-recovery-validation-0001', 5, 5, 9, 2.2,
        'USD', now() + interval '2 minutes', 'test-model-v1', 0.8, null
    );
    v_trade_id := (v_result->>'trade_id')::uuid;
    perform public.alpha_bot_mark_purchase_pending(v_account_key, v_trade_id);
    perform public.alpha_bot_record_purchase_outcome(
        v_account_key, v_trade_id, 'purchase_unknown', null, null
    );

    begin
        perform public.alpha_bot_record_purchase_outcome(
            v_account_key, v_trade_id, 'open', '900000888', 5.01
        );
        raise exception 'Ambiguous recovery accepted a buy price above the approved ceiling';
    exception when others then
        if sqlerrm not like '%valid buy price within the approved ceiling%' then
            raise;
        end if;
    end;

    begin
        perform public.alpha_bot_record_purchase_outcome(
            v_account_key, v_trade_id, 'open', null, 4.99
        );
        raise exception 'Ambiguous recovery accepted a missing Deriv contract ID';
    exception when others then
        if sqlerrm not like '%valid buy price within the approved ceiling%' then
            raise;
        end if;
    end;

    select status into v_status
      from public.alpha_bot_trades where id = v_trade_id;
    select open_exposure into v_exposure
      from public.alpha_bot_sessions where id = v_session_id;
    if v_status <> 'purchase_unknown' or v_exposure <> 5 then
        raise exception 'Rejected recovery evidence changed the ambiguous trade or released exposure';
    end if;

    -- A concrete contract ID and a price within the original ceiling can
    -- recover the same reservation exactly once.
    v_result := public.alpha_bot_record_purchase_outcome(
        v_account_key, v_trade_id, 'open', '900000888', 4.99
    );
    if v_result->>'status' <> 'open'
       or v_result->>'recovered_from_ambiguous_purchase' <> 'true' then
        raise exception 'Valid Deriv recovery evidence did not advance the trade';
    end if;
    perform public.alpha_bot_settle_trade(
        v_account_key, v_trade_id, 'won', 1, '900000888'
    );

    -- A Deriv contract ID already attached to another ledger row must never
    -- be attached to a second reservation, even during ambiguous recovery.
    declare
        v_other_account text := repeat('9', 64);
        v_other_session uuid;
        v_other_trade uuid;
    begin
        insert into public.alpha_bot_sessions(
            account_key, environment, state, currency, stop_loss, target_profit,
            max_stake, max_combined_exposure, heartbeat_at
        ) values (
            v_other_account, 'demo', 'running', 'USD', 20, 30, 10, 20, now()
        ) returning id into v_other_session;

        v_result := public.alpha_bot_reserve_purchase(
            v_other_account, v_other_session, 'alpha-recovery-duplicate-contract-0001', 'R_10',
            'rise-fall', 'CALL', 'proposal-recovery-duplicate-0001', 5, 5, 9, 2.2,
            'USD', now() + interval '2 minutes', 'test-model-v1', 0.8, null
        );
        v_other_trade := (v_result->>'trade_id')::uuid;
        perform public.alpha_bot_mark_purchase_pending(v_other_account, v_other_trade);
        perform public.alpha_bot_record_purchase_outcome(
            v_other_account, v_other_trade, 'purchase_unknown', null, null
        );

        begin
            perform public.alpha_bot_record_purchase_outcome(
                v_other_account, v_other_trade, 'open', '900000888', 4.99
            );
            raise exception 'Ambiguous recovery reused a Deriv contract ID already assigned to another trade';
        exception when unique_violation then
            null;
        end;

        select status into v_status
          from public.alpha_bot_trades where id = v_other_trade;
        select open_exposure into v_exposure
          from public.alpha_bot_sessions where id = v_other_session;
        if v_status <> 'purchase_unknown' or v_exposure <> 5 then
            raise exception 'Duplicate contract ID collision changed trade state or released exposure';
        end if;
    end;
end;
$recovery_validation$;

rollback;
