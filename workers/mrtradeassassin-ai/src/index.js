const ALLOWED_ORIGINS = new Set(["https://mrtradeassassin.vercel.app"]);
const ALLOWED_BOTS = new Set(["over-under", "even-odd", "matches-differs", "rise-fall"]);
const ALLOWED_CONTRACTS = new Set(["DIGITOVER", "DIGITUNDER", "DIGITEVEN", "DIGITODD", "DIGITMATCH", "DIGITDIFF", "CALL", "PUT"]);
const MODEL = "@cf/openai/gpt-oss-20b";
const MAX_BODY_BYTES = 16_000;

function json(data, status = 200, origin = "") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...(origin ? {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "content-type, authorization",
        "vary": "Origin",
      } : {}),
    },
  });
}

function validPayload(body) {
  return Boolean(
    body &&
    typeof body === "object" &&
    !Array.isArray(body) &&
    ALLOWED_BOTS.has(body.botId) &&
    ALLOWED_CONTRACTS.has(body.contract) &&
    typeof body.symbol === "string" &&
    /^[A-Z0-9_]{2,20}$/.test(body.symbol) &&
    (body.market === undefined || (typeof body.market === "string" && body.market.length <= 80)) &&
    (body.barrier === undefined || body.barrier === null || String(body.barrier).length <= 8) &&
    body.indicators &&
    typeof body.indicators === "object" &&
    Number.isFinite(Number(body.indicators.quantitativeScore)) &&
    Number(body.indicators.quantitativeScore) >= 0 &&
    Number(body.indicators.quantitativeScore) <= 100 &&
    typeof body.indicators.summary === "string" &&
    body.indicators.summary.length <= 1200 &&
    Array.isArray(body.marketData) &&
    body.marketData.length >= 20 &&
    body.marketData.length <= 80 &&
    body.marketData.every((value) => Number.isFinite(Number(value)))
  );
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ error: "Origin not allowed" }, 403);

    if (request.method === "OPTIONS") {
      if (!ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "content-type, authorization",
          "access-control-max-age": "600",
          "vary": "Origin",
        },
      });
    }

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        service: "MrTradeAssassin AI",
        status: "provisioned",
        provider: "OpenAI open-weight model hosted by Cloudflare Workers AI",
        inferenceEnabled: env.AI_ENABLED === "true",
        model: MODEL,
      });
    }
    if (request.method !== "POST" || url.pathname !== "/v1/analyze") {
      return json({ error: "Not found" }, 404, origin);
    }
    if (!env.API_SECRET || request.headers.get("Authorization") !== \`Bearer \${env.API_SECRET}\`) {
      return json({ error: "Unauthorized" }, 401, origin);
    }
    if (env.AI_ENABLED !== "true") {
      return json({ error: "Inference is disabled until free-tier eligibility and a hard usage limit are verified.", status: "not_enabled" }, 503, origin);
    }

    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > MAX_BODY_BYTES) return json({ error: "Payload too large" }, 413, origin);

    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
      return json({ error: "Payload too large" }, 413, origin);
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return json({ error: "Invalid JSON" }, 400, origin);
    }
    if (!validPayload(body)) return json({ error: "Invalid analysis payload" }, 400, origin);

    const prompt = [
      "Review the proposed Deriv synthetic-index contract using ONLY the supplied observations and indicators. Do not invent data, probabilities, or certainty. Do not claim random digit outcomes are predictable. Return HOLD unless the supplied evidence is coherent, current, and strong. You are advisory only; do not authorize or execute trades. Return JSON only, exactly with keys: decision (BUY or HOLD), confidence (integer 0-100 describing confidence in the quality of this review, NOT win probability), reason (short evidence-based explanation).",
      JSON.stringify({
        botId: body.botId,
        symbol: body.symbol,
        market: body.market,
        contract: body.contract,
        barrier: body.barrier,
        indicators: body.indicators,
        marketData: body.marketData,
      }),
    ].join("\n");

    try {
      const result = await env.AI.run(MODEL, {
        messages: [
          { role: "system", content: "You are a conservative quantitative signal reviewer. HOLD on weak, contradictory, stale, or insufficient evidence. Never promise profitable outcomes." },
          { role: "user", content: prompt },
        ],
        max_tokens: 220,
        temperature: 0.1,
      });
      return json({ model: MODEL, advisoryOnly: true, result }, 200, origin);
    } catch {
      return json({ error: "Inference provider error" }, 502, origin);
    }
  },
};
