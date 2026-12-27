import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const DERIV_APP_ID = Deno.env.get("DERIV_APP_ID") ?? "";
const DERIV_ACCOUNTS_URL = "https://api.derivws.com/trading/v1/options/accounts";
const ALLOWED_ORIGINS = new Set(["https://mrtradeassassin.vercel.app"]);
const rateLimits = new Map<string, number>();

type JsonRecord = Record<string, unknown>;

const json = (body: unknown, status = 200, origin = "") =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
    },
  });

function validMoney(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 1_000_000_000;
}

function normalizeAccounts(payload: JsonRecord): JsonRecord[] {
  if (Array.isArray(payload.data)) return payload.data.filter((item): item is JsonRecord =>
    typeof item === "object" && item !== null && !Array.isArray(item));
  if (typeof payload.data === "object" && payload.data !== null && !Array.isArray(payload.data)) {
    return [payload.data as JsonRecord];
  }
  return [];
}

async function deriveAccountKey(accountId: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SERVICE_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(accountId));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function callRpc(name: string, body: JsonRecord): Promise<Response> {
  return await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") ?? "";
  const corsOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "";
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": corsOrigin,
      "Access-Control-Allow-Headers": "authorization, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
    }});
  }
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, corsOrigin);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: "session_controller_not_configured" }, 503, corsOrigin);

  const derivToken = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  if (derivToken.length < 20 || derivToken.length > 4096) {
    return json({ error: "deriv_auth_required" }, 401, corsOrigin);
  }

  const rawBody = await req.text();
  if (rawBody.length > 4000) return json({ error: "payload_too_large" }, 413, corsOrigin);
  let body: JsonRecord;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return json({ error: "invalid_json_object" }, 400, corsOrigin);
    }
    body = parsed as JsonRecord;
  } catch {
    return json({ error: "invalid_json" }, 400, corsOrigin);
  }

  const action = String(body.action ?? "");
  if (!["status", "start", "stop", "confirm_stop", "heartbeat"].includes(action)) {
    return json({ error: "unsupported_action" }, 400, corsOrigin);
  }

  try {
    const derivHeaders: Record<string, string> = {
      Authorization: `Bearer ${derivToken}`,
      Accept: "application/json",
    };
    if (DERIV_APP_ID) derivHeaders["Deriv-App-ID"] = DERIV_APP_ID;

    const accountResponse = await fetch(DERIV_ACCOUNTS_URL, {
      headers: derivHeaders,
      signal: AbortSignal.timeout(8000),
    });
    if (!accountResponse.ok) {
      return json({ error: accountResponse.status === 401 ? "deriv_auth_invalid" : "deriv_account_verification_failed" },
        accountResponse.status === 401 ? 401 : 502, corsOrigin);
    }

    const accountPayload = await accountResponse.json() as JsonRecord;
    const accounts = normalizeAccounts(accountPayload);
    const requestedAccountId = typeof body.accountId === "string" ? body.accountId.trim() : "";
    if (!requestedAccountId || requestedAccountId.length > 64) {
      return json({ error: "selected_demo_account_required" }, 400, corsOrigin);
    }

    const account = accounts.find(item => item.account_id === requestedAccountId);
    if (!account) return json({ error: "deriv_account_mismatch" }, 403, corsOrigin);
    if (account.account_type !== "demo") {
      return json({ error: "demo_account_only" }, 403, corsOrigin);
    }
    if (account.status !== "active") return json({ error: "demo_account_not_active" }, 403, corsOrigin);

    const currency = typeof account.currency === "string" ? account.currency.toUpperCase() : "";
    if (!/^[A-Z]{3,8}$/.test(currency)) return json({ error: "demo_currency_unverified" }, 403, corsOrigin);
    const accountKey = await deriveAccountKey(requestedAccountId);
    const now = Date.now();
    // Throttle repeated calls to the same action, but allow legitimate
    // state transitions such as STOP immediately followed by confirm_stop.
    const rateLimitKey = accountKey + ":" + action;
    const last = rateLimits.get(rateLimitKey) ?? 0;
    if (now - last < 500) return json({ error: "request_rate_limited" }, 429, corsOrigin);
    if (rateLimits.size > 2000) rateLimits.clear();
    rateLimits.set(rateLimitKey, now);

    if (action === "start") {
      const stopLoss = body.stopLoss;
      const targetProfit = body.targetProfit;
      const maxStake = body.maxStake;
      const maxCombinedExposure = body.maxCombinedExposure;
      if (!validMoney(stopLoss) || !validMoney(targetProfit) ||
          !validMoney(maxStake) || !validMoney(maxCombinedExposure) ||
          maxStake > maxCombinedExposure) {
        return json({ error: "invalid_risk_limits" }, 400, corsOrigin);
      }
      if (typeof body.currency === "string" && body.currency.toUpperCase() !== currency) {
        return json({ error: "currency_mismatch" }, 409, corsOrigin);
      }
      const response = await callRpc("alpha_bot_start_demo_session", {
        p_account_key: accountKey,
        p_currency: currency,
        p_stop_loss: stopLoss,
        p_target_profit: targetProfit,
        p_max_stake: maxStake,
        p_max_combined_exposure: maxCombinedExposure,
      });
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 240);
        return json({ error: "session_start_rejected", detail }, response.status === 400 ? 409 : 502, corsOrigin);
      }
      const sessionId = await response.json();
      return json({ started: true, executionEnabled: false, environment: "demo", sessionId, currency }, 201, corsOrigin);
    }

    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      if (action !== "status") return json({ error: "valid_session_id_required" }, 400, corsOrigin);
    }

    if (action === "status") {
      const params = new URLSearchParams({
        select: "id,state,environment,currency,stop_loss,target_profit,max_stake,max_combined_exposure,realized_pnl,open_exposure,revision,stop_reason,started_at,stopped_at,heartbeat_at,created_at,updated_at",
        account_key: `eq.${accountKey}`,
        archived_at: "is.null",
        order: "created_at.desc",
        limit: "1",
      });
      const response = await fetch(`${SUPABASE_URL}/rest/v1/alpha_bot_sessions?${params.toString()}`, {
        headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
        signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) return json({ error: "session_status_unavailable" }, 502, corsOrigin);
      const sessions = await response.json() as JsonRecord[];
      const session = Array.isArray(sessions) ? sessions[0] ?? null : null;
      let outstandingTrades: JsonRecord[] = [];
      if (session && typeof session.id === "string") {
        const tradeParams = new URLSearchParams({
          select: "id,status",
          account_key: `eq.${accountKey}`,
          session_id: `eq.${session.id}`,
          status: "in.(purchase_pending,purchase_unknown,open)",
          order: "created_at.asc",
          limit: "25",
        });
        const tradesResponse = await fetch(`${SUPABASE_URL}/rest/v1/alpha_bot_trades?${tradeParams.toString()}`, {
          headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
          signal: AbortSignal.timeout(7000),
        });
        if (!tradesResponse.ok) return json({ error: "outstanding_trade_recovery_unavailable" }, 502, corsOrigin);
        outstandingTrades = await tradesResponse.json() as JsonRecord[];
      }
      let recentTrades: JsonRecord[] = [];
      let recentEvents: JsonRecord[] = [];
      if (session && typeof session.id === "string") {
        const historyParams = new URLSearchParams({
          select: "id,symbol,contract_type,status,stake,payout,profit,currency,created_at,settled_at",
          account_key: `eq.${accountKey}`,
          session_id: `eq.${session.id}`,
          order: "created_at.desc",
          limit: "20",
        });
        const historyResponse = await fetch(`${SUPABASE_URL}/rest/v1/alpha_bot_trades?${historyParams.toString()}`, {
          headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
          signal: AbortSignal.timeout(7000),
        });
        if (!historyResponse.ok) return json({ error: "trade_history_unavailable" }, 502, corsOrigin);
        recentTrades = await historyResponse.json() as JsonRecord[];

        const eventParams = new URLSearchParams({
          select: "id,event_type,severity,details,created_at",
          account_key: `eq.${accountKey}`,
          session_id: `eq.${session.id}`,
          order: "created_at.desc",
          limit: "20",
        });
        const eventResponse = await fetch(`${SUPABASE_URL}/rest/v1/alpha_bot_session_events?${eventParams.toString()}`, {
          headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
          signal: AbortSignal.timeout(7000),
        });
        if (!eventResponse.ok) return json({ error: "session_event_history_unavailable" }, 502, corsOrigin);
        recentEvents = await eventResponse.json() as JsonRecord[];
      }
      return json({
        session,
        outstandingTrades: outstandingTrades.map(trade => ({
          tradeId: trade.id,
          status: trade.status,
        })),
        recentTrades,
        recentEvents,
        reconciliationRequired: outstandingTrades.length > 0,
        executionEnabled: false,
      }, 200, corsOrigin);
    }

    if (action === "stop") {
      const response = await callRpc("alpha_bot_request_stop", {
        p_account_key: accountKey,
        p_session_id: sessionId,
        p_reason: typeof body.reason === "string" ? body.reason.slice(0, 120) : "user_requested",
      });
      if (!response.ok) return json({ error: "stop_request_failed" }, 502, corsOrigin);
      const accepted = await response.json();
      return json({ stopRequested: accepted === true, state: accepted === true ? "stopping" : "not_active",
        note: "New purchases are blocked; open contracts must be reconciled before stop confirmation." }, 200, corsOrigin);
    }

    if (action === "confirm_stop") {
      const response = await callRpc("alpha_bot_confirm_stop", {
        p_account_key: accountKey,
        p_session_id: sessionId,
      });
      if (!response.ok) return json({ error: "stop_confirmation_failed" }, 502, corsOrigin);
      const confirmed = await response.json();
      return json({ stopConfirmed: confirmed === true,
        state: confirmed === true ? "stopped" : "waiting_for_contract_reconciliation",
        note: confirmed === true ? "All tracked contracts are reconciled." :
          "At least one purchase is pending, ambiguous or still open. The session remains in stopping state." }, 200, corsOrigin);
    }

    const response = await callRpc("alpha_bot_session_heartbeat", {
      p_account_key: accountKey,
      p_session_id: sessionId,
    });
    if (!response.ok) return json({ error: "session_heartbeat_failed" }, 502, corsOrigin);
    const accepted = await response.json();
    return json({ heartbeat: accepted === true, state: accepted === true ? "running" : "not_running" }, 200, corsOrigin);
  } catch {
    return json({ error: "alpha_bot_session_service_unavailable" }, 502, corsOrigin);
  }
});
