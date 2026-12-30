import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { extractCollectorBearerToken } from "./authorization.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const DERIV_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
const SYMBOLS = [
  "1HZ10V", "1HZ15V", "1HZ25V", "1HZ30V", "1HZ50V", "1HZ75V", "1HZ90V",
  "1HZ100V", "R_10", "R_25", "R_50", "R_75", "R_100",
];

// The collector runs every 15 minutes. Fetch a rolling 1,000-tick window per
// market and serialize requests. The previous implementation requested up to
// 20,000 ticks per market while launching all 13 history requests at once,
// repeatedly triggering Deriv ticks_history rate limits.
const PAGE_SIZE = 1000;
const REQUEST_GAP_MS = 900;
const MAX_RETRIES = 3;

type Tick = { epoch: number; quote: number };
type HistoryResult = { ticks: Tick[]; error?: string };

async function rpc(name: string, body: Record<string, unknown>) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`${name} failed (${response.status}): ${raw.slice(0, 300)}`);
  return raw ? JSON.parse(raw) : null;
}

function fetchDerivHistory(): Promise<Map<string, HistoryResult>> {
  return new Promise((resolve, reject) => {
    const results = new Map<string, HistoryResult>();
    const ws = new WebSocket(DERIV_WS);
    let symbolIndex = 0;
    let attempts = 0;
    let requestId = 0;
    let requestTimer: ReturnType<typeof setTimeout> | null = null;
    let nextTimer: ReturnType<typeof setTimeout> | null = null;
    let overallTimer: ReturnType<typeof setTimeout> | null = null;
    let finished = false;

    const cleanup = () => {
      if (requestTimer) clearTimeout(requestTimer);
      if (nextTimer) clearTimeout(nextTimer);
      if (overallTimer) clearTimeout(overallTimer);
      try { ws.close(); } catch { /* already closed */ }
    };
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      cleanup();
      if (error) reject(error);
      else resolve(results);
    };
    const scheduleNext = (delay = REQUEST_GAP_MS) => {
      if (finished) return;
      if (symbolIndex >= SYMBOLS.length) {
        finish();
        return;
      }
      nextTimer = setTimeout(requestCurrentSymbol, delay);
    };
    const failCurrentSymbol = (symbol: string, reason: string) => {
      results.set(symbol, { ticks: [], error: reason.slice(0, 240) });
      symbolIndex += 1;
      scheduleNext();
    };
    const retryCurrentSymbol = (symbol: string) => {
      if (attempts >= MAX_RETRIES) {
        failCurrentSymbol(symbol, "Deriv history request failed after retries.");
        return;
      }
      const backoff = Math.min(10_000, 1500 * (2 ** (attempts - 1)));
      nextTimer = setTimeout(() => sendAttempt(symbol), backoff);
    };
    const sendAttempt = (symbol: string) => {
      if (finished || ws.readyState !== WebSocket.OPEN) return;
      attempts += 1;
      requestId += 1;
      const currentRequestId = requestId;
      try {
        ws.send(JSON.stringify({
          ticks_history: symbol,
          count: PAGE_SIZE,
          end: "latest",
          style: "ticks",
          req_id: currentRequestId,
        }));
      } catch (error) {
        retryCurrentSymbol(symbol);
        return;
      }
      if (requestTimer) clearTimeout(requestTimer);
      requestTimer = setTimeout(() => {
        if (attempts < MAX_RETRIES) retryCurrentSymbol(symbol);
        else failCurrentSymbol(symbol, "Deriv history request timed out after retries.");
      }, 12_000);
    };
    const requestCurrentSymbol = () => {
      if (finished || ws.readyState !== WebSocket.OPEN) return;
      const symbol = SYMBOLS[symbolIndex];
      if (!symbol) { finish(); return; }
      attempts = 0;
      sendAttempt(symbol);
    };

    ws.onopen = () => scheduleNext(0);
    ws.onmessage = event => {
      let message: any;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (Number(message.req_id) !== requestId || finished) return;
      if (requestTimer) clearTimeout(requestTimer);
      requestTimer = null;

      const symbol = SYMBOLS[symbolIndex];
      if (!symbol) return;
      if (message.error) {
        const reason = String(message.error.message || "Deriv history request failed.");
        if (/rate.?limit|too many|try again/i.test(reason) && attempts < MAX_RETRIES) {
          retryCurrentSymbol(symbol);
          return;
        }
        failCurrentSymbol(symbol, reason);
        return;
      }
      if (message.msg_type !== "history" || !message.history) {
        failCurrentSymbol(symbol, "Unexpected Deriv history response.");
        return;
      }

      const prices = Array.isArray(message.history.prices) ? message.history.prices : [];
      const times = Array.isArray(message.history.times) ? message.history.times : [];
      const unique = new Map<number, Tick>();
      prices.forEach((price: unknown, index: number) => {
        const quote = Number(price);
        const epoch = Number(times[index]);
        if (Number.isFinite(quote) && quote > 0 && Number.isInteger(epoch) && epoch > 0) {
          unique.set(epoch, { epoch, quote });
        }
      });
      const ticks = Array.from(unique.values()).sort((a, b) => a.epoch - b.epoch);
      results.set(symbol, { ticks });
      symbolIndex += 1;
      scheduleNext();
    };

    ws.onerror = () => finish(new Error("Could not connect to Deriv public market-data WebSocket."));
    ws.onclose = () => {
      if (!finished && symbolIndex < SYMBOLS.length) {
        finish(new Error("Deriv closed the market-data connection before all symbols were collected."));
      }
    };
    overallTimer = setTimeout(() => {
      if (!finished) finish(new Error("Deriv history collection exceeded the 120-second safety timeout."));
    }, 120_000);
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), {
      status: 405,
      headers: { "content-type": "application/json", allow: "POST" },
    });
  }
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return Response.json({ error: "collector_not_configured" }, { status: 503 });
  }

  const collectorToken = extractCollectorBearerToken(req.headers.get("authorization"));
  if (!collectorToken || !(await rpc("authorize_training_collector", { p_token: collectorToken }))) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  let runId: string | null = null;
  try {
    const claimed = await rpc("claim_training_collection", {});
    if (!claimed) {
      return Response.json({
        error: "collection_cooldown",
        message: "A collection run completed or started within the last 15 minutes.",
      }, { status: 429 });
    }
    runId = String(claimed);

    const histories = await fetchDerivHistory();
    let received = 0;
    let inserted = 0;
    let failed = 0;
    const details: Record<string, unknown> = {};

    for (const symbol of SYMBOLS) {
      const result = histories.get(symbol);
      if (!result || result.error) {
        failed += 1;
        details[symbol] = { status: "failed", error: result?.error || "No response" };
        continue;
      }
      received += result.ticks.length;
      const count = result.ticks.length
        ? await rpc("ingest_training_ticks", { p_symbol: symbol, p_ticks: result.ticks })
        : 0;
      inserted += Number(count || 0);
      details[symbol] = {
        status: "completed",
        received: result.ticks.length,
        inserted: Number(count || 0),
      };
    }

    const status = failed === 0 ? "completed" : (received > 0 ? "partial" : "failed");
    await rpc("finish_training_collection", {
      p_run_id: runId,
      p_status: status,
      p_error: failed ? `${failed} symbol request(s) failed.` : null,
    });

    const response = {
      status,
      symbols_requested: SYMBOLS.length,
      symbols_failed: failed,
      ticks_per_symbol_requested: PAGE_SIZE,
      ticks_received: received,
      ticks_inserted: inserted,
      details,
    };
    return Response.json(response, { status: failed === SYMBOLS.length ? 502 : 200 });
  } catch (error) {
    if (runId) {
      try {
        await rpc("finish_training_collection", {
          p_run_id: runId,
          p_status: "failed",
          p_error: String(error).slice(0, 1000),
        });
      } catch { /* preserve the original collection failure */ }
    }
    return Response.json({
      error: "collection_failed",
      message: String(error).slice(0, 500),
    }, { status: 502 });
  }
});
