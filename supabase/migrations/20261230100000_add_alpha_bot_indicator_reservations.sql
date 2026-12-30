-- Indicator-only reservations: no model probability or fabricated expected value.
create or replace function public.alpha_bot_reserve_indicator_purchase(
  p_account_key text, p_session_id uuid, p_idempotency_key text,
  p_symbol text, p_contract_code text, p_proposal_id text,
  p_stake numeric, p_buy_price numeric, p_payout numeric,
  p_currency text, p_proposal_expires_at timestamptz,
  p_indicator_version text, p_indicator_score numeric,
  p_indicator_entry_price numeric, p_indicator_tick_epoch bigint,
  p_barrier text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_session public.alpha_bot_sessions%rowtype; v_existing public.alpha_bot_trades%rowtype; v_trade_id uuid;
begin
  if p_account_key !~ '^[a-f0-9]{64}$' or p_idempotency_key !~ '^[A-Za-z0-9:_-]{16,128}$'
    or p_symbol not in ('1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V','R_10','R_25','R_50','R_75','R_100')
    or p_contract_code not in ('CALL','PUT') or p_proposal_id is null or length(p_proposal_id) not between 4 and 128
    or p_stake is null or p_stake <= 0 or p_buy_price is null or p_buy_price <= 0
    or p_payout is null or p_payout <= p_buy_price or p_currency !~ '^[A-Z]{3,8}$'
    or p_proposal_expires_at is null or p_proposal_expires_at <= now()
    or p_indicator_version is null or length(p_indicator_version) not between 1 and 128
    or p_indicator_score is null or p_indicator_score not between 0 and 100
    or p_indicator_entry_price is null or p_indicator_entry_price <= 0
    or p_indicator_tick_epoch is null or p_indicator_tick_epoch <= 0 then
    raise exception 'Invalid indicator reservation parameters';
  end if;
  select * into v_session from public.alpha_bot_sessions
    where id=p_session_id and account_key=p_account_key for update;
  if not found then raise exception 'Alpha Bot session not found'; end if;
  select * into v_existing from public.alpha_bot_trades
    where account_key=p_account_key and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.session_id<>p_session_id or v_existing.symbol<>p_symbol
      or v_existing.contract_type<>'rise-fall' or v_existing.contract_code<>p_contract_code
      or v_existing.stake<>p_stake or v_existing.currency<>p_currency
      or v_existing.metadata->>'strategy_source'<>'technical-indicators'
      or v_existing.metadata->>'indicator_version'<>p_indicator_version
      or (v_existing.metadata->>'indicator_score')::numeric<>p_indicator_score then
      raise exception 'Indicator idempotency key conflicts with another signal';
    end if;
    return jsonb_build_object('created',false,'trade_id',v_existing.id,'status',v_existing.status,
      'stake_reserved',v_existing.status in ('proposal_approved','purchase_pending','purchase_unknown','open'),
      'execution_authorized',false);
  end if;
  if v_session.environment<>'demo' or v_session.state<>'running' or v_session.currency<>p_currency
    or v_session.heartbeat_at is null or v_session.heartbeat_at<now()-interval '60 seconds'
    or v_session.heartbeat_at>now()+interval '5 seconds' then
    raise exception 'Alpha Bot session is not trade-ready';
  end if;
  if p_stake>v_session.max_stake or v_session.open_exposure+p_stake>v_session.max_combined_exposure
    or v_session.realized_pnl<=-v_session.stop_loss or v_session.realized_pnl>=v_session.target_profit then
    raise exception 'Alpha Bot risk limit exceeded';
  end if;
  insert into public.alpha_bot_trades(session_id,account_key,idempotency_key,symbol,contract_type,
    contract_code,proposal_id,status,stake,buy_price,payout,expected_value,currency,proposal_expires_at,metadata)
  values(p_session_id,p_account_key,p_idempotency_key,p_symbol,'rise-fall',p_contract_code,p_proposal_id,
    'proposal_approved',p_stake,p_buy_price,p_payout,0,p_currency,p_proposal_expires_at,
    jsonb_build_object('strategy_source','technical-indicators','indicator_version',p_indicator_version,
      'indicator_score',p_indicator_score,'indicator_entry_price',p_indicator_entry_price,
      'indicator_tick_epoch',p_indicator_tick_epoch,'barrier',p_barrier,'reservation_only',true))
  returning id into v_trade_id;
  update public.alpha_bot_sessions set open_exposure=open_exposure+p_stake,revision=revision+1,updated_at=now()
    where id=p_session_id and account_key=p_account_key;
  return jsonb_build_object('created',true,'trade_id',v_trade_id,'status','proposal_approved',
    'stake_reserved',true,'execution_authorized',false);
end; $$;
revoke all on function public.alpha_bot_reserve_indicator_purchase(text,uuid,text,text,text,text,numeric,numeric,numeric,text,timestamptz,text,numeric,numeric,bigint,text) from public,anon,authenticated;
grant execute on function public.alpha_bot_reserve_indicator_purchase(text,uuid,text,text,text,text,numeric,numeric,numeric,text,timestamptz,text,numeric,numeric,bigint,text) to service_role;

create or replace function public.alpha_bot_refresh_indicator_proposal(
  p_account_key text,p_trade_id uuid,p_new_proposal_id text,p_new_buy_price numeric,
  p_new_payout numeric,p_new_expiry timestamptz
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_trade public.alpha_bot_trades%rowtype; v_session public.alpha_bot_sessions%rowtype;
begin
  select * into v_trade from public.alpha_bot_trades where id=p_trade_id and account_key=p_account_key for update;
  if not found or v_trade.status<>'proposal_approved'
    or v_trade.metadata->>'strategy_source'<>'technical-indicators' then
    raise exception 'Indicator reservation is not awaiting quote refresh';
  end if;
  select * into v_session from public.alpha_bot_sessions where id=v_trade.session_id and account_key=p_account_key for update;
  if not found or v_session.environment<>'demo' or v_session.state<>'running'
    or v_session.heartbeat_at is null or v_session.heartbeat_at<now()-interval '60 seconds'
    or v_session.heartbeat_at>now()+interval '5 seconds'
    or v_session.realized_pnl<=-v_session.stop_loss or v_session.realized_pnl>=v_session.target_profit then
    raise exception 'Alpha Bot session is not trade-ready';
  end if;
  if p_new_proposal_id is null or length(p_new_proposal_id) not between 4 and 128
    or p_new_buy_price is null or p_new_buy_price<=0 or p_new_buy_price>v_trade.buy_price
    or p_new_payout is null or p_new_payout<=p_new_buy_price
    or p_new_expiry is null or p_new_expiry<=now() then
    raise exception 'Fresh indicator proposal exceeds price ceiling or is invalid';
  end if;
  update public.alpha_bot_trades set proposal_id=p_new_proposal_id,buy_price=p_new_buy_price,
    payout=p_new_payout,proposal_expires_at=p_new_expiry,updated_at=now(),
    metadata=metadata||jsonb_build_object('fresh_quote_validated_at',now())
    where id=p_trade_id and account_key=p_account_key;
  return jsonb_build_object('updated',true,'maximum_price',v_trade.buy_price,'fresh_price',p_new_buy_price);
end; $$;
revoke all on function public.alpha_bot_refresh_indicator_proposal(text,uuid,text,numeric,numeric,timestamptz) from public,anon,authenticated;
grant execute on function public.alpha_bot_refresh_indicator_proposal(text,uuid,text,numeric,numeric,timestamptz) to service_role;
