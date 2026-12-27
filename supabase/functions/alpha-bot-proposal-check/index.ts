import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const DERIV_APP_ID = Deno.env.get("DERIV_APP_ID") ?? "";
const DERIV_ACCOUNTS_URL = "https://api.derivws.com/trading/v1/options/accounts";
const DERIV_PUBLIC_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
const ALLOWED_ORIGINS = new Set(["https://mrtradeassassin.vercel.app"]);
const MAX_CLOCK_SKEW_MS = 60_000;
const EV_SAFETY_MARGIN = 0.02;

type JsonRecord = Record<string, unknown>;
type Family = "rise-fall" | "over-under" | "even-odd" | "matches-differs";

const json = (body: unknown, status = 200, origin = "") => new Response(JSON.stringify(body), {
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
  if (Array.isArray(payload.data)) return payload.data.filter((v): v is JsonRecord =>
    typeof v === "object" && v !== null && !Array.isArray(v));
  if (typeof payload.data === "object" && payload.data !== null && !Array.isArray(payload.data)) {
    return [payload.data as JsonRecord];
  }
  return [];
}
async function deriveAccountKey(accountId: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE_KEY),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(accountId));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function contractCode(family: Family, direction: string, barrier: unknown): { code: string; barrier?: string } | null {
  if (family === "rise-fall" && (direction === "rise" || direction === "fall")) {
    return { code: direction === "rise" ? "CALL" : "PUT" };
  }
  if (family === "over-under" && (direction === "over" || direction === "under")) {
    const n = Number(barrier);
    if (!Number.isInteger(n) || n < 0 || n > 9) return null;
    if ((direction === "over" && n > 8) || (direction === "under" && n < 1)) return null;
    return { code: direction === "over" ? "DIGITOVER" : "DIGITUNDER", barrier: String(n) };
  }
  if (family === "even-odd" && (direction === "even" || direction === "odd")) {
    return { code: direction === "even" ? "DIGITEVEN" : "DIGITODD" };
  }
  if (family === "matches-differs" && (direction === "matches" || direction === "differs")) {
    const n = Number(barrier);
    if (!Number.isInteger(n) || n < 0 || n > 9) return null;
    return { code: direction === "matches" ? "DIGITMATCH" : "DIGITDIFF", barrier: String(n) };
  }
  return null;
}


function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
async function verifyModelAttestation(
  token: unknown, accountKey: string, sessionId: string, symbol: string, family: Family,
  direction: string, barrier: string | undefined, contract: string,
): Promise<{ probability: number; modelVersion: string } | null> {
  if (typeof token !== "string" || token.length > 4000) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  let payload: JsonRecord;
  try {
    payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0]))) as JsonRecord;
  } catch { return null; }
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE_KEY),
    { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  let valid = false;
  try {
    const signature = new Uint8Array(decodeBase64Url(parts[1])).buffer as ArrayBuffer;
    valid = await crypto.subtle.verify("HMAC", key, signature, new TextEncoder().encode(parts[0]));
  }
  catch { return null; }
  const issuedAt = Number(payload.issuedAt);
  const probability = Number(payload.probability);
  const age = Date.now() - issuedAt;
  if (!valid || payload.v !== 1 || payload.accountKey !== accountKey ||
      payload.sessionId !== sessionId || payload.symbol !== symbol || payload.family !== family ||
      payload.direction !== direction || (payload.barrier ?? undefined) !== barrier ||
      payload.contractCode !== contract || !Number.isFinite(probability) ||
      probability <= 0 || probability >= 1 || !Number.isFinite(issuedAt) ||
      age < -5000 || age > 25_000 ||
      typeof payload.modelVersion !== "string" || !payload.modelVersion) return null;
  return { probability, modelVersion: payload.modelVersion };
}

async function getProposal(request: JsonRecord): Promise<JsonRecord> {
  return await new Promise((resolve, reject) => {
    const ws = new WebSocket(DERIV_PUBLIC_WS);
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* no-op */ }
      reject(new Error("proposal_timeout"));
    }, 9000);
    ws.onopen = () => ws.send(JSON.stringify(request));
    ws.onmessage = event => {
      let message: JsonRecord;
      try { message = JSON.parse(String(event.data)) as JsonRecord; }
      catch { return; }
      if (message.msg_type === "proposal" && typeof message.proposal === "object" && message.proposal !== null) {
        clearTimeout(timer);
        ws.close();
        resolve(message.proposal as JsonRecord);
      } else if (message.error) {
        clearTimeout(timer);
        ws.close();
        reject(new Error("deriv_proposal_rejected"));
      }
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error("proposal_connection_failed"));
    };
    ws.onclose = () => {
      // If the server closed before a valid proposal, timeout/error handling wins.
    };
  });
}

async function readSession(accountKey: string, sessionId: string): Promise<JsonRecord | null> {
  const params = new URLSearchParams({
    select: "id,state,environment,currency,stop_loss,target_profit,max_stake,max_combined_exposure,realized_pnl,open_exposure,heartbeat_at",
    id: `eq.${sessionId}`,
    account_key: `eq.${accountKey}`,
    archived_at: "is.null",
    limit: "1",
  });
  const response = await fetch(`${SUPABASE_URL}/rest/v1/alpha_bot_sessions?${params.toString()}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error("session_lookup_failed");
  const rows = await response.json();
  return Array.isArray(rows) ? rows[0] ?? null : null;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") ?? "";
  const corsOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    "Access-Control-Allow-Origin": corsOrigin,
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  }});
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, corsOrigin);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: "proposal_gate_not_configured" }, 503, corsOrigin);

  const derivToken = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  if (derivToken.length < 20 || derivToken.length > 4096) return json({ error: "deriv_auth_required" }, 401, corsOrigin);

  let body: JsonRecord;
  try {
    const raw = await req.text();
    if (raw.length > 4000) return json({ error: "payload_too_large" }, 413, corsOrigin);
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return json({ error: "invalid_json_object" }, 400, corsOrigin);
    body = parsed as JsonRecord;
  } catch {
    return json({ error: "invalid_json" }, 400, corsOrigin);
  }

  try {
    const accountId = typeof body.accountId === "string" ? body.accountId.trim() : "";
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    const symbol = typeof body.symbol === "string" ? body.symbol : "";
    const family = body.family as Family;
    const direction = typeof body.direction === "string" ? body.direction : "";
    const stake = body.stake;
    const reserveRequested = body.action === "reserve";
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
    if (!accountId || accountId.length > 64 ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId) ||
        !/^[A-Z0-9_]{2,30}$/.test(symbol) ||
        !["rise-fall", "over-under", "even-odd", "matches-differs"].includes(family) ||
        !validMoney(stake) || typeof body.modelAttestation !== "string" ||
        (reserveRequested && !/^[A-Za-z0-9:_-]{16,128}$/.test(idempotencyKey))) {
      return json({ error: "invalid_candidate" }, 400, corsOrigin);
    }
    const mapped = contractCode(family, direction, body.barrier);
    if (!mapped) return json({ error: "unsupported_contract_parameters" }, 400, corsOrigin);

    const headers: Record<string, string> = { Authorization: `Bearer ${derivToken}`, Accept: "application/json" };
    if (DERIV_APP_ID) headers["Deriv-App-ID"] = DERIV_APP_ID;
    const accountResponse = await fetch(DERIV_ACCOUNTS_URL, {
      headers, signal: AbortSignal.timeout(8000),
    });
    if (!accountResponse.ok) return json({ error: "deriv_account_verification_failed" }, accountResponse.status === 401 ? 401 : 502, corsOrigin);
    const accountPayload = await accountResponse.json() as JsonRecord;
    const account = normalizeAccounts(accountPayload).find(item => item.account_id === accountId);
    if (!account || account.account_type !== "demo" || account.status !== "active") {
      return json({ error: "active_demo_account_required" }, 403, corsOrigin);
    }
    const currency = typeof account.currency === "string" ? account.currency.toUpperCase() : "";
    if (!/^[A-Z]{3,8}$/.test(currency)) return json({ error: "demo_currency_unverified" }, 403, corsOrigin);

    const accountKey = await deriveAccountKey(accountId);
    const attestation = await verifyModelAttestation(body.modelAttestation, accountKey, sessionId, symbol, family,
      direction, mapped.barrier, mapped.code);
    if (!attestation) return json({ error: "model_attestation_invalid_or_expired" }, 409, corsOrigin);
    const probability = attestation.probability;
    const session = await readSession(accountKey, sessionId);
    if (!session) return json({ error: "session_not_found" }, 404, corsOrigin);
    if (session.environment !== "demo" || session.state !== "running" || session.currency !== currency) {
      return json({ error: "session_not_trade_ready" }, 409, corsOrigin);
    }
    const heartbeat = Date.parse(String(session.heartbeat_at ?? ""));
    if (!Number.isFinite(heartbeat) || Date.now() - heartbeat > MAX_CLOCK_SKEW_MS || heartbeat > Date.now() + 5000) {
      return json({ error: "session_heartbeat_stale" }, 409, corsOrigin);
    }
    const maxStake = Number(session.max_stake);
    const maxExposure = Number(session.max_combined_exposure);
    const openExposure = Number(session.open_exposure);
    const realizedPnl = Number(session.realized_pnl);
    const stopLoss = Number(session.stop_loss);
    const targetProfit = Number(session.target_profit);
    if (![maxStake, maxExposure, openExposure, realizedPnl, stopLoss, targetProfit].every(Number.isFinite) ||
        stake > maxStake || openExposure + stake > maxExposure) {
      return json({ error: "risk_limits_block_candidate" }, 409, corsOrigin);
    }
    if (realizedPnl <= -stopLoss || realizedPnl >= targetProfit) {
      return json({ error: "session_profit_or_loss_limit_reached" }, 409, corsOrigin);
    }
    if (currency !== String(body.currency ?? currency).toUpperCase()) return json({ error: "currency_mismatch" }, 409, corsOrigin);

    const proposalRequest: JsonRecord = {
      proposal: 1,
      amount: stake,
      basis: "stake",
      contract_type: mapped.code,
      currency,
      duration: 1,
      duration_unit: "t",
      underlying_symbol: symbol,
      req_id: 72104,
    };
    if (mapped.barrier !== undefined) proposalRequest.barrier = mapped.barrier;
    const proposal = await getProposal(proposalRequest);
    const askPrice = Number(proposal.ask_price);
    const payout = Number(proposal.payout);
    const proposalId = typeof proposal.id === "string" ? proposal.id : "";
    if (!proposalId || !Number.isFinite(askPrice) || askPrice <= 0 ||
        !Number.isFinite(payout) || payout <= askPrice ||
        String(proposal.currency ?? currency).toUpperCase() !== currency) {
      return json({ error: "invalid_deriv_proposal" }, 502, corsOrigin);
    }

    const breakEvenProbability = askPrice / payout;
    const expectedValue = probability * payout - askPrice;
    const requiredProbability = breakEvenProbability + EV_SAFETY_MARGIN;
    const positiveExpectedValue = probability >= requiredProbability && expectedValue > 0;
    let reservation: JsonRecord | null = null;
    if (reserveRequested && positiveExpectedValue) {
      const expiryRaw = Number(proposal.date_expiry);
      const expiry = Number.isFinite(expiryRaw)
        ? new Date(expiryRaw > 10_000_000_000 ? expiryRaw : expiryRaw * 1000).toISOString()
        : "";
      if (!expiry || Date.parse(expiry) <= Date.now()) {
        return json({ error: "proposal_expiry_unavailable_or_expired" }, 409, corsOrigin);
      }
      const reservationResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/rpc/alpha_bot_reserve_purchase`,
        {
          method: "POST",
          headers: {
            apikey: SERVICE_KEY,
            Authorization: `Bearer ${SERVICE_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            p_account_key: accountKey,
            p_session_id: sessionId,
            p_idempotency_key: idempotencyKey,
            p_symbol: symbol,
            p_contract_type: family,
            p_contract_code: mapped.code,
            p_proposal_id: proposalId,
            p_stake: stake,
            p_buy_price: askPrice,
            p_payout: payout,
            p_expected_value: expectedValue,
            p_currency: currency,
            p_proposal_expires_at: expiry,
            p_model_version: attestation.modelVersion,
            p_model_probability: probability,
            p_barrier: mapped.barrier ?? null,
          }),
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!reservationResponse.ok) {
        const errorBody = await reservationResponse.text();
        return json({ error: "atomic_risk_reservation_failed", detail: errorBody.slice(0, 300) }, 409, corsOrigin);
      }
      const reservationBody = await reservationResponse.json();
      reservation = (typeof reservationBody === "object" && reservationBody !== null)
        ? reservationBody as JsonRecord
        : { result: reservationBody };
    }
    return json({
      candidate: {
        symbol, family, contractType: mapped.code, direction,
        barrier: mapped.barrier ?? null, duration: 1, durationUnit: "t",
        currency, stake, proposalId,
        askPrice, payout, breakEvenProbability,
        modelProbability: probability, modelVersion: attestation.modelVersion, expectedValue,
        requiredProbability, positiveExpectedValue,
        quoteReceivedAt: new Date().toISOString(),
        quoteExpiresAt: proposal.date_expiry ?? null,
      },
      risk: {
        sessionState: session.state,
        stakeWithinLimit: stake <= maxStake,
        combinedExposureWithinLimit: openExposure + stake <= maxExposure,
        profitAndLossLimitsClear: realizedPnl > -stopLoss && realizedPnl < targetProfit,
      },
      eligibleForReview: positiveExpectedValue,
      reservation,
      stakeReserved: reservation !== null,
      executionAuthorized: false,
      modelProbabilityTrusted: true,
      reason: "The probability is HMAC-attested by the server-side validated registry inference endpoint using Deriv tick history. This endpoint still does not authorize or purchase a contract.",
    }, 200, corsOrigin);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown_error";
    const status = reason === "proposal_timeout" || reason === "proposal_connection_failed" ? 502 : 502;
    return json({ error: "proposal_check_failed", reason }, status, corsOrigin);
  }
});
