import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const DERIV_ACCOUNTS_URL = "https://api.derivws.com/trading/v1/options/accounts";
const ALLOWED_ORIGINS = new Set(["https://mrtradeassassin.vercel.app"]);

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

  const authorization = req.headers.get("authorization") ?? "";
  const derivToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  if (!derivToken || derivToken.length < 20 || derivToken.length > 4096) {
    return json({ error: "deriv_auth_required" }, 401, corsOrigin);
  }
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return json({ error: "forecast_ledger_not_configured" }, 503, corsOrigin);
  }

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400, corsOrigin); }

  const symbols = new Set(["1HZ10V","1HZ15V","1HZ25V","1HZ30V","1HZ50V","1HZ75V","1HZ90V","1HZ100V","R_10","R_25","R_50","R_75","R_100"]);
  const families = new Set(["rise-fall","over-under","even-odd","matches-differs"]);
  const family = String(body.contractType ?? "");
  const probabilities = Array.isArray(body.probabilities) ? body.probabilities.map(Number) : [];
  const classes = family === "matches-differs" ? 10 : 2;
  if (!symbols.has(String(body.symbol)) || !families.has(family) ||
      typeof body.predictionKey !== "string" || body.predictionKey.length < 8 || body.predictionKey.length > 300 ||
      typeof body.modelVersion !== "string" || !body.modelVersion || body.modelVersion.length > 100 ||
      !Number.isSafeInteger(body.issuedEpoch) || !Number.isFinite(Number(body.issueQuote)) || Number(body.issueQuote) <= 0 ||
      !Number.isInteger(body.horizonTicks) || body.horizonTicks !== 1 ||
      !Number.isInteger(body.decimals) || Number(body.decimals) < 0 || Number(body.decimals) > 10 ||
      !Number.isInteger(body.predictedClass) || Number(body.predictedClass) < 0 || Number(body.predictedClass) >= classes ||
      probabilities.length !== classes || probabilities.some(p => !Number.isFinite(p) || p < 0 || p > 1) ||
      Math.abs(probabilities.reduce((a,b) => a+b,0)-1) > 0.002) {
    return json({ error: "invalid_forecast_payload" }, 400, corsOrigin);
  }

  try {
    // The Deriv OAuth token is the caller credential. Confirm it against Deriv
    // and, when supplied, ensure the selected account belongs to that token.
    const accountResponse = await fetch(DERIV_ACCOUNTS_URL, {
      headers: { Authorization: "Bearer " + derivToken, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!accountResponse.ok) return json({ error: "deriv_auth_invalid" }, 401, corsOrigin);
    const accountPayload = await accountResponse.json();
    const accounts = Array.isArray(accountPayload?.data) ? accountPayload.data : [];
    if (!accounts.length) return json({ error: "deriv_account_not_found" }, 403, corsOrigin);
    const accountId = typeof body.accountId === "string" ? body.accountId : "";
    if (accountId && !accounts.some((account: any) => account?.account_id === accountId)) {
      return json({ error: "deriv_account_mismatch" }, 403, corsOrigin);
    }

    const rpcResponse = await fetch(SUPABASE_URL + "/rest/v1/rpc/record_live_model_forecast", {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: "Bearer " + SERVICE_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_prediction_key: body.predictionKey,
        p_symbol: body.symbol,
        p_contract_type: family,
        p_model_version: body.modelVersion,
        p_issued_epoch: body.issuedEpoch,
        p_issue_quote: body.issueQuote,
        p_horizon_ticks: body.horizonTicks,
        p_decimals: body.decimals,
        p_predicted_class: body.predictedClass,
        p_probabilities: probabilities,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!rpcResponse.ok) {
      const detail = (await rpcResponse.text()).slice(0, 200);
      return json({ error: "forecast_record_failed", detail }, rpcResponse.status === 400 ? 400 : 502, corsOrigin);
    }
    return json({ recorded: true }, 202, corsOrigin);
  } catch {
    return json({ error: "forecast_ledger_unavailable" }, 502, corsOrigin);
  }
});
