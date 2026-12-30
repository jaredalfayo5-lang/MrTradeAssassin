-- Indicator reservation RPCs are present, service-role-only, and never exposed to clients.
do $$
declare
  reserve_oid regprocedure := to_regprocedure('public.alpha_bot_reserve_indicator_purchase(text,uuid,text,text,text,text,numeric,numeric,numeric,text,timestamptz,text,numeric,numeric,bigint,text)');
  refresh_oid regprocedure := to_regprocedure('public.alpha_bot_refresh_indicator_proposal(text,uuid,text,numeric,numeric,timestamptz)');
begin
  if reserve_oid is null then raise exception 'indicator reservation RPC missing'; end if;
  if refresh_oid is null then raise exception 'indicator quote refresh RPC missing'; end if;
  if has_function_privilege('anon', reserve_oid, 'EXECUTE')
     or has_function_privilege('authenticated', reserve_oid, 'EXECUTE') then
    raise exception 'indicator reservation RPC must not be executable by client roles';
  end if;
  if has_function_privilege('anon', refresh_oid, 'EXECUTE')
     or has_function_privilege('authenticated', refresh_oid, 'EXECUTE') then
    raise exception 'indicator quote refresh RPC must not be executable by client roles';
  end if;
  if not has_function_privilege('service_role', reserve_oid, 'EXECUTE')
     or not has_function_privilege('service_role', refresh_oid, 'EXECUTE') then
    raise exception 'service role must be able to execute indicator RPCs';
  end if;
end $$;
