import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const DERIV_APP_ID = Deno.env.get("DERIV_APP_ID") ?? "";
const DERIV_ACCOUNTS_URL = "https://api.derivws.com/trading/v1/options/accounts";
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
async function wsRequest(ws: WebSocket, request: JsonRecord, reqId: number, type: string): Promise<JsonRecord> {
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener("message", listener);
      reject(new Error("deriv_contract_status_timeout"));
    }, 9000);
    const listener = (event: MessageEvent) => {
      let message: JsonRecord;
      try { message = JSON.parse(String(event.data)) as JsonRecord; } catch { return; }
      if (Number(message.req_id) !== reqId) return;
      if (message.error) {
        clearTimeout(timer); ws.removeEventListener("message", listener);
        reject(new Error("deriv_contract_status_rejected"));
        return;
      }
      if (message.msg_type === type) {
        clearTimeout(timer); ws.removeEventListener("message", listener); resolve(message);
      }
    };
    ws.addEventListener("message", listener);
    ws.send(JSON.stringify({ ...request, req_id: reqId }));
  });
}
async function rpc(name: string, payload: JsonRecord): Promise<unknown> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("alpha_bot_reconciliation_rpc_failed");
  return await response.json();
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") ?? "", corsOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    "Access-Control-Allow-Origin": corsOrigin, "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
  }});
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, corsOrigin);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: "reconciliation_not_configured" }, 503, corsOrigin);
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
  if (!accountId || accountId.length > 64 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tradeId)) {
    return json({ error: "account_and_trade_id_required" }, 400, corsOrigin);
  }

  try {
    const derivHeaders: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    if (DERIV_APP_ID) derivHeaders["Deriv-App-ID"] = DERIV_APP_ID;
    const accountsResponse = await fetch(DERIV_ACCOUNTS_URL, {
      headers: derivHeaders, signal: AbortSignal.timeout(8000),
    });
    if (!accountsResponse.ok) return json({ error: "deriv_account_verification_failed" }, 401, corsOrigin);
    const accountsPayload = await accountsResponse.json() as JsonRecord;
    const accounts = Array.isArray(accountsPayload.data) ? accountsPayload.data as JsonRecord[] : [];
    const account = accounts.find(item => item.account_id === accountId &&
      item.account_type === "demo" && item.status === "active");
    if (!account) return json({ error: "active_demo_account_required" }, 403, corsOrigin);

    const accountKey = await deriveAccountKey(accountId);
    const params = new URLSearchParams({
      select: "id,session_id,status,deriv_contract_id,stake,currency,symbol,contract_code,purchase_requested_at",
      id: `eq.${tradeId}`, account_key: `eq.${accountKey}`, limit: "1",
    });
    const tradeResponse = await fetch(`${SUPABASE_URL}/rest/v1/alpha_bot_trades?${params}`, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
      signal: AbortSignal.timeout(7000),
    });
    if (!tradeResponse.ok) throw new Error("trade_ledger_lookup_failed");
    const trades = await tradeResponse.json() as JsonRecord[];
    const trade = trades[0];
    if (!trade) return json({ error: "trade_not_found" }, 404, corsOrigin);
    if (!["purchase_pending", "purchase_unknown", "open"].includes(String(trade.status))) {
      return json({ error: "trade_is_not_reconcilable", status: trade.status }, 409, corsOrigin);
    }

    const otpResponse = await fetch(`${DERIV_ACCOUNTS_URL}/${encodeURIComponent(accountId)}/otp`, {
      method: "POST", headers: derivHeaders, signal: AbortSignal.timeout(8000),
    });
    if (!otpResponse.ok) return json({ error: "deriv_websocket_otp_failed" }, 502, corsOrigin);
    const otpPayload = await otpResponse.json() as JsonRecord;
    const data = otpPayload.data as JsonRecord | undefined;
    const wsUrl = typeof data?.url === "string" ? data.url : "";
    if (!wsUrl.startsWith("wss://api.derivws.com/trading/v1/options/ws/demo?")) {
      return json({ error: "invalid_demo_websocket_url" }, 502, corsOrigin);
    }

    const ws = new WebSocket(wsUrl);
    let status: JsonRecord;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("deriv_websocket_connect_timeout")), 7000);
        ws.onopen = () => { clearTimeout(timer); resolve(); };
        ws.onerror = () => { clearTimeout(timer); reject(new Error("deriv_websocket_connect_failed")); };
      });
      if (trade.status === "purchase_pending" || trade.status === "purchase_unknown") {
        const requestedAt = Date.parse(String(trade.purchase_requested_at ?? ""));
        if (!Number.isFinite(requestedAt)) {
          return json({ status: "manual_reconciliation_required",
            reason: "Purchase request timestamp is missing; no automated conclusion is safe.",
            executionAuthorized: false }, 409, corsOrigin);
        }
        if (Date.now() - requestedAt < 8000) {
          return json({ status: "reconciliation_waiting",
            retryAfterSeconds: Math.ceil((8000 - (Date.now() - requestedAt)) / 1000),
            retryAllowed: false, executionAuthorized: false }, 202, corsOrigin);
        }
        const statementResponse = await wsRequest(ws, {
          statement: 1, action_type: "buy", description: 1, limit: 999,
          date_from: Math.max(0, Math.floor(requestedAt / 1000) - 3),
        }, 44022, "statement");
        const statement = statementResponse.statement as JsonRecord | undefined;
        const transactions = Array.isArray(statement?.transactions)
          ? statement.transactions as JsonRecord[] : [];
        const stake = Number(trade.stake);
        const matches = transactions.filter(tx => {
          const txTime = Number(tx.transaction_time);
          const txAmount = Math.abs(Number(tx.amount));
          const shortcode = String(tx.shortcode ?? "");
          const txCurrency = String(tx.currency ?? "").toUpperCase();
          const appMatches = !DERIV_APP_ID || String(tx.app_id ?? "") === DERIV_APP_ID;
          const hasContractId = typeof tx.contract_id === "string" ||
            (typeof tx.contract_id === "number" && Number.isFinite(tx.contract_id));
          return tx.action_type === "buy" && hasContractId &&
            Number.isFinite(txTime) &&
            txTime >= Math.floor(requestedAt / 1000) - 3 &&
            txTime <= Math.floor(Date.now() / 1000) + 2 &&
            Number.isFinite(txAmount) && Math.abs(txAmount - stake) <= 0.0000001 &&
            txCurrency === String(trade.currency).toUpperCase() &&
            shortcode.includes(String(trade.symbol)) &&
            shortcode.includes(String(trade.contract_code)) && appMatches;
        });
        if (matches.length > 1) {
          return json({ status: "manual_reconciliation_required",
            reason: "Multiple statement purchases match the same reservation; automatic contract attribution is ambiguous.",
            retryAllowed: false, executionAuthorized: false }, 409, corsOrigin);
        }
        if (matches.length === 1) {
          const tx = matches[0];
          const contractId = String(tx.contract_id);
          await rpc("alpha_bot_record_purchase_outcome", {
            p_account_key: accountKey, p_trade_id: tradeId,
            p_outcome: "open", p_deriv_contract_id: contractId,
            p_buy_price: Math.abs(Number(tx.amount)),
          });
          return json({ status: "purchase_recovered", contractId,
            recoveredFrom: "deriv_statement", executionAuthorized: false }, 200, corsOrigin);
        }
        // A single empty statement response is not proof that Deriv did not
        // accept the buy. Keep the reservation and require another reconciliation
        // pass; never release exposure based on absence from one snapshot.
        return json({ status: "reconciliation_waiting",
          reason: "No matching buy is visible in this statement snapshot. The purchase remains ambiguous and its stake stays reserved.",
          retryAfterSeconds: 15, retryAllowed: false,
          executionAuthorized: false }, 202, corsOrigin);
      }

      const response = await wsRequest(ws, {
        proposal_open_contract: 1,
        contract_id: Number(trade.deriv_contract_id),
      }, 44021, "proposal_open_contract");
      status = response.proposal_open_contract as JsonRecord;
      if (!status || String(status.contract_id) !== String(trade.deriv_contract_id)) {
        return json({ error: "deriv_contract_identity_mismatch" }, 409, corsOrigin);
      }
    } finally { try { ws.close(); } catch { /* no-op */ } }

    const settled = status.is_sold === 1 || status.is_sold === true ||
      status.is_expired === 1 || status.is_expired === true;
    if (!settled) {
      return json({ status: "open", contractId: String(status.contract_id),
        currentProfit: Number.isFinite(Number(status.profit)) ? Number(status.profit) : null,
        executionAuthorized: false }, 200, corsOrigin);
    }
    const finalStatus = String(status.status ?? "").toLowerCase();
    if (!["won", "lost", "sold"].includes(finalStatus)) {
      return json({ error: "unrecognized_settlement_status", status: finalStatus }, 409, corsOrigin);
    }
    const profit = Number(status.profit);
    if (!Number.isFinite(profit)) return json({ error: "invalid_settlement_profit" }, 502, corsOrigin);
    const settlement = await rpc("alpha_bot_settle_trade", {
      p_account_key: accountKey,
      p_trade_id: tradeId,
      p_final_status: finalStatus,
      p_profit: profit,
      p_deriv_contract_id: String(status.contract_id),
    });
    return json({ status: "settled", settlement, executionAuthorized: false }, 200, corsOrigin);
  } catch (error) {
    return json({ error: "reconciliation_failed",
      reason: error instanceof Error ? error.message : "unknown_error" }, 502, corsOrigin);
  }
});
