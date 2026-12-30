import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const DERIV_APP_ID = Deno.env.get("DERIV_APP_ID") ?? "";
// Explicit demo-only indicator execution. Account and session checks below remain mandatory.
const DEMO_EXECUTION_ENABLED = true;
const DERIV_ACCOUNTS_URL = "https://api.derivws.com/trading/v1/options/accounts";
const DERIV_PUBLIC_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
const ALLOWED_ORIGINS = new Set(["https://mrtradeassassin.vercel.app"]);
type JsonRecord = Record<string, unknown>;

const json = (body: unknown, status = 200, origin = "") => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" },
});
async function deriveAccountKey(accountId: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE_KEY),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(accountId));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
function randomReqId(): number {
  const bytes = crypto.getRandomValues(new Uint32Array(1));
  return 100_000 + (bytes[0] % 900_000_000);
}
async function rpc(name: string, payload: JsonRecord): Promise<unknown> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST", headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`rpc_${name}_failed`);
  return await response.json();
}
async function wsCall(ws: WebSocket, request: JsonRecord, reqId: number, msgType: string,
  timeoutMs = 9000): Promise<JsonRecord> {
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener("message", listener);
      reject(new Error(`deriv_${msgType}_timeout`));
    }, timeoutMs);
    const listener = (event: MessageEvent) => {
      let message: JsonRecord;
      try { message = JSON.parse(String(event.data)) as JsonRecord; } catch { return; }
      if (Number(message.req_id) !== reqId) return;
      clearTimeout(timer);
      ws.removeEventListener("message", listener);
      if (message.error) {
        const error = message.error as JsonRecord;
        reject(new Error(typeof error.code === "string" ? `deriv_${msgType}_${error.code}` : `deriv_${msgType}_rejected`));
        return;
      }
      if (message.msg_type !== msgType) {
        reject(new Error(`unexpected_deriv_${msgType}_response`));
        return;
      }
      resolve(message);
    };
    ws.addEventListener("message", listener);
    try { ws.send(JSON.stringify({ ...request, req_id: reqId })); }
    catch {
      clearTimeout(timer);
      ws.removeEventListener("message", listener);
      reject(new Error("deriv_websocket_send_failed"));
    }
  });
}
async function publicProposal(request: JsonRecord): Promise<JsonRecord> {
  const ws = new WebSocket(DERIV_PUBLIC_WS);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("public_quote_connect_timeout")), 6000);
      ws.onopen = () => { clearTimeout(timer); resolve(); };
      ws.onerror = () => { clearTimeout(timer); reject(new Error("public_quote_connect_failed")); };
    });
    const response = await wsCall(ws, request, randomReqId(), "proposal", 7000);
    const proposal = response.proposal;
    if (!proposal || typeof proposal !== "object") throw new Error("invalid_fresh_proposal");
    return proposal as JsonRecord;
  } finally { try { ws.close(); } catch { /* no-op */ } }
}
function toIsoExpiry(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const date = new Date(n > 10_000_000_000 ? n : n * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}
function proposalParameters(trade: JsonRecord): JsonRecord | null {
  const family = String(trade.contract_type ?? "");
  const code = String(trade.contract_code ?? "");
  const metadata = trade.metadata && typeof trade.metadata === "object"
    ? trade.metadata as JsonRecord : {};
  const barrier = metadata.barrier;
  const valid = (
    (family === "rise-fall" && ["CALL", "PUT"].includes(code)) ||
    (family === "over-under" && ["DIGITOVER", "DIGITUNDER"].includes(code)) ||
    (family === "even-odd" && ["DIGITEVEN", "DIGITODD"].includes(code)) ||
    (family === "matches-differs" && ["DIGITMATCH", "DIGITDIFF"].includes(code))
  );
  if (!valid) return null;
  if (["DIGITOVER", "DIGITUNDER", "DIGITMATCH", "DIGITDIFF"].includes(code) &&
      (typeof barrier !== "string" || !/^[0-9]$/.test(barrier))) return null;
  return {
    proposal: 1, amount: Number(trade.stake), basis: "stake",
    contract_type: code, currency: String(trade.currency),
    duration: 1, duration_unit: "t", underlying_symbol: String(trade.symbol),
    ...(barrier !== null && barrier !== undefined ? { barrier } : {}),
  };
}
async function recordUnknown(accountKey: string, tradeId: string): Promise<void> {
  await rpc("alpha_bot_record_purchase_outcome", {
    p_account_key: accountKey, p_trade_id: tradeId, p_outcome: "purchase_unknown",
  });
}
async function releaseUnsubmitted(accountKey: string, tradeId: string, reason: string): Promise<boolean> {
  try {
    const result = await rpc("alpha_bot_release_reservation", {
      p_account_key: accountKey, p_trade_id: tradeId, p_reason: reason,
    }) as JsonRecord;
    return result.updated === true || (result.idempotent === true && result.status === "cancelled");
  } catch {
    // Only proposal_approved reservations can be released; pending claims stay reconciliation-only.
    return false;
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") ?? "";
  const corsOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    "Access-Control-Allow-Origin": corsOrigin, "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
  }});
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, corsOrigin);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: "executor_not_configured" }, 503, corsOrigin);
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  if (token.length < 20 || token.length > 4096) return json({ error: "deriv_auth_required" }, 401, corsOrigin);

  let body: JsonRecord;
  try {
    const raw = await req.text();
    if (raw.length > 1500) return json({ error: "payload_too_large" }, 413, corsOrigin);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "invalid_json" }, 400, corsOrigin);
    body = parsed as JsonRecord;
  } catch { return json({ error: "invalid_json" }, 400, corsOrigin); }

  const accountId = typeof body.accountId === "string" ? body.accountId.trim() : "";
  const tradeId = typeof body.tradeId === "string" ? body.tradeId : "";
  if (body.environment !== "demo" || body.confirmDemoExecution !== true ||
      !accountId || accountId.length > 64 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tradeId)) {
    return json({ error: "explicit_demo_execution_confirmation_and_valid_ids_required" }, 400, corsOrigin);
  }

  const accountKey = await deriveAccountKey(accountId);
  let pendingMarked = false;
  let reservationLoaded = false;
  let ws: WebSocket | null = null;
  try {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    if (DERIV_APP_ID) headers["Deriv-App-ID"] = DERIV_APP_ID;
    const accountsResponse = await fetch(DERIV_ACCOUNTS_URL, {
      headers, signal: AbortSignal.timeout(8000),
    });
    if (!accountsResponse.ok) return json({ error: "deriv_account_verification_failed" },
      accountsResponse.status === 401 ? 401 : 502, corsOrigin);
    const accountPayload = await accountsResponse.json() as JsonRecord;
    const accounts = Array.isArray(accountPayload.data) ? accountPayload.data as JsonRecord[] : [];
    const account = accounts.find(item => item.account_id === accountId &&
      item.account_type === "demo" && item.status === "active");
    if (!account) return json({ error: "active_demo_account_required" }, 403, corsOrigin);
    const currency = typeof account.currency === "string" ? account.currency.toUpperCase() : "";
    if (!/^[A-Z]{3,8}$/.test(currency)) return json({ error: "demo_currency_unverified" }, 403, corsOrigin);

    const query = new URLSearchParams({
      select: "id,session_id,status,symbol,contract_type,contract_code,proposal_id,stake,buy_price,payout,expected_value,currency,proposal_expires_at,metadata",
      id: `eq.${tradeId}`, account_key: `eq.${accountKey}`, limit: "1",
    });
    const tradeResponse = await fetch(`${SUPABASE_URL}/rest/v1/alpha_bot_trades?${query}`, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
      signal: AbortSignal.timeout(7000),
    });
    if (!tradeResponse.ok) throw new Error("reservation_lookup_failed");
    const rows = await tradeResponse.json() as JsonRecord[];
    const trade = rows[0];
    if (!trade) return json({ error: "reservation_not_found" }, 404, corsOrigin);
    if (trade.status !== "proposal_approved") {
      return json({ error: "reservation_not_executable", status: trade.status,
        instruction: "A purchase may only be submitted once. Reconcile pending or unknown outcomes; do not retry." }, 409, corsOrigin);
    }
    if (trade.status === "proposal_approved") reservationLoaded = true;

    // When the fail-closed switch is off, release this still-unsubmitted
    // reservation so it cannot strand stake/exposure in the session ledger.
    // This check occurs only after the caller's active demo account and the
    // account-scoped reservation have both been independently verified.
    if (!DEMO_EXECUTION_ENABLED) {
      const reservationReleased = await releaseUnsubmitted(accountKey, tradeId, "demo_execution_disabled");
      return json({
        error: "demo_execution_disabled",
        executionEnabled: false,
        retryAllowed: false,
        reservationReleased,
      }, 423, corsOrigin);
    }

    if (trade.currency !== currency) {
      await releaseUnsubmitted(accountKey, tradeId, "currency_mismatch");
      return json({ error: "reservation_currency_mismatch" }, 409, corsOrigin);
    }
    const parameters = proposalParameters(trade);
    if (!parameters || !Number.isFinite(Number(trade.buy_price)) || Number(trade.buy_price) <= 0) {
      await releaseUnsubmitted(accountKey, tradeId, "invalid_reservation_parameters");
      return json({ error: "reservation_contract_parameters_invalid" }, 409, corsOrigin);
    }

    // Fresh public quote; it must remain inside the exact previously approved price ceiling.
    const freshProposal = await publicProposal(parameters);
    const askPrice = Number(freshProposal.ask_price);
    const payout = Number(freshProposal.payout);
    const proposalId = typeof freshProposal.id === "string" ? freshProposal.id : "";
    const expiry = toIsoExpiry(freshProposal.date_expiry);
    if (!proposalId || !Number.isFinite(askPrice) || askPrice <= 0 ||
        !Number.isFinite(payout) || payout <= askPrice || !expiry ||
        Date.parse(expiry) <= Date.now() ||
        Date.parse(expiry) - Date.now() > 120_000 ||
        askPrice > Number(trade.buy_price)) {
      await releaseUnsubmitted(accountKey, tradeId, "fresh_quote_rejected");
      return json({ error: "fresh_quote_outside_approved_price_ceiling" }, 409, corsOrigin);
    }

    const indicatorOnly = (trade.metadata as JsonRecord | undefined)?.strategy_source === "technical-indicators";
    const refreshed = await rpc(indicatorOnly
      ? "alpha_bot_refresh_indicator_proposal"
      : "alpha_bot_refresh_approved_proposal", {
      p_account_key: accountKey, p_trade_id: tradeId,
      p_new_proposal_id: proposalId, p_new_buy_price: askPrice,
      p_new_payout: payout, p_new_expiry: expiry,
    }) as JsonRecord;
    if (refreshed.updated !== true) {
      await releaseUnsubmitted(accountKey, tradeId, "fresh_quote_update_failed");
      return json({ error: "fresh_quote_reservation_update_failed" }, 409, corsOrigin);
    }

    // Obtain and open the demo-authenticated socket before claiming the one-time purchase transition.
    const otpResponse = await fetch(`${DERIV_ACCOUNTS_URL}/${encodeURIComponent(accountId)}/otp`, {
      method: "POST", headers, signal: AbortSignal.timeout(8000),
    });
    if (!otpResponse.ok) {
      await releaseUnsubmitted(accountKey, tradeId, "demo_otp_failed_before_purchase");
      return json({ error: "deriv_demo_otp_failed" }, 502, corsOrigin);
    }
    const otpPayload = await otpResponse.json() as JsonRecord;
    const otpData = otpPayload.data as JsonRecord | undefined;
    const wsUrl = typeof otpData?.url === "string" ? otpData.url : "";
    if (!wsUrl.startsWith("wss://api.derivws.com/trading/v1/options/ws/demo?")) {
      await releaseUnsubmitted(accountKey, tradeId, "invalid_demo_websocket_url");
      return json({ error: "deriv_demo_websocket_url_invalid" }, 502, corsOrigin);
    }
    ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("demo_websocket_connect_timeout")), 7000);
      ws!.onopen = () => { clearTimeout(timer); resolve(); };
      ws!.onerror = () => { clearTimeout(timer); reject(new Error("demo_websocket_connect_failed")); };
    });

    const claim = await rpc("alpha_bot_mark_purchase_pending", {
      p_account_key: accountKey, p_trade_id: tradeId,
    }) as JsonRecord;
    if (claim.updated !== true || claim.status !== "purchase_pending") {
      await releaseUnsubmitted(accountKey, tradeId, "purchase_transition_not_claimed");
      return json({ error: "purchase_transition_not_claimed" }, 409, corsOrigin);
    }
    pendingMarked = true;

    // A single proposal-ID buy with an explicit maximum price. Never retry this call.
    let buyResponse: JsonRecord;
    try {
      buyResponse = await wsCall(ws, {
        buy: proposalId, price: askPrice,
      }, randomReqId(), "buy", 10_000);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown_error";
      if (reason.startsWith("deriv_buy_")) {
        try {
          await rpc("alpha_bot_record_purchase_outcome", {
            p_account_key: accountKey, p_trade_id: tradeId, p_outcome: "rejected",
          });
        } catch { /* retain pending reservation for reconciliation if ledger update fails */ }
        return json({ error: "deriv_purchase_rejected", reason, retryAllowed: false }, 409, corsOrigin);
      }
      try { await recordUnknown(accountKey, tradeId); } catch { /* ledger remains pending for reconciliation */ }
      return json({ error: "purchase_outcome_unknown", reason,
        retryAllowed: false, reconcileRequired: true }, 202, corsOrigin);
    }

    const buy = buyResponse.buy as JsonRecord | undefined;
    const contractId = buy?.contract_id;
    const buyPrice = Number(buy?.buy_price);
    const buyPayout = Number(buy?.payout);
    if (!buy || (typeof contractId !== "string" && typeof contractId !== "number") ||
        !Number.isFinite(buyPrice) || buyPrice <= 0 || buyPrice > askPrice ||
        !Number.isFinite(buyPayout) || buyPayout <= buyPrice) {
      try { await recordUnknown(accountKey, tradeId); } catch { /* ledger remains pending for reconciliation */ }
      return json({ error: "purchase_response_unverifiable",
        retryAllowed: false, reconcileRequired: true }, 202, corsOrigin);
    }

    await rpc("alpha_bot_record_purchase_outcome", {
      p_account_key: accountKey, p_trade_id: tradeId,
      p_outcome: "open", p_deriv_contract_id: String(contractId),
      p_buy_price: buyPrice,
    });
    return json({
      purchased: true, environment: "demo", contractId: String(contractId),
      buyPrice, payout: buyPayout, currency,
      status: "open", retryAllowed: false, demoExecutionCompleted: true,
    }, 200, corsOrigin);
  } catch (error) {
    if (!pendingMarked && reservationLoaded) {
      await releaseUnsubmitted(accountKey, tradeId, "execution_precheck_failed");
    }
    if (pendingMarked) {
      try { await recordUnknown(accountKey, tradeId); } catch { /* pending remains reconciliation-required */ }
      return json({ error: "purchase_outcome_unknown",
        reason: error instanceof Error ? error.message : "unknown_error",
        retryAllowed: false, reconcileRequired: true }, 202, corsOrigin);
    }
    return json({ error: "demo_execution_rejected",
      reason: error instanceof Error ? error.message : "unknown_error" }, 409, corsOrigin);
  } finally {
    try { ws?.close(); } catch { /* no-op */ }
  }
});
