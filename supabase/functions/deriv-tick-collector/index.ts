import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const DERIV_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
const SYMBOLS = [
  "1HZ10V", "1HZ15V", "1HZ25V", "1HZ30V", "1HZ50V", "1HZ75V", "1HZ90V",
  "1HZ100V", "R_10", "R_25", "R_50", "R_75", "R_100",
];
const PAGE_SIZE = 1000;
const MAX_PAGES = 20;
const TICKS_PER_SYMBOL = PAGE_SIZE * MAX_PAGES;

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
  const text = await response.text();
  if (!response.ok) throw new Error(`${name} failed (${response.status}): ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

function fetchDerivHistory() {
  return new Promise<Map<string, { ticks: { epoch: number; quote: number }[]; error?: string }>>((resolve, reject) => {
    const results = new Map<string, { ticks: { epoch: number; quote: number }[]; error?: string }>();
    const states = new Map(SYMBOLS.map(symbol => [symbol, { ticks: [] as { epoch: number; quote: number }[], pages: 0 }]));
    const pending = new Map<number, { symbol: string; page: number }>();
    const ws = new WebSocket(DERIV_WS);
    let nextReqId = 1;
    let finished = false;
    const timeout = setTimeout(() => {
      try { ws.close(); } catch {}
      if (!finished) reject(new Error("Deriv paginated history request timed out."));
    }, 120000);
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      try { ws.close(); } catch {}
      resolve(results);
    };
    const completeSymbol = (symbol: string, error?: string) => {
      const state = states.get(symbol);
      results.set(symbol, { ticks: state?.ticks || [], ...(error ? { error } : {}) });
      if (results.size === SYMBOLS.length) finish();
    };
    const requestPage = (symbol: string, end: number | "latest") => {
      const state = states.get(symbol);
      if (!state || finished) return;
      state.pages++;
      const reqId = nextReqId++;
      pending.set(reqId, { symbol, page: state.pages });
      ws.send(JSON.stringify({ ticks_history: symbol, count: PAGE_SIZE, end, style: "ticks", req_id: reqId }));
    };
    ws.onopen = () => SYMBOLS.forEach(symbol => requestPage(symbol, "latest"));
    ws.onmessage = event => {
      let message: any;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      const reqId = Number(message.req_id);
      const request = pending.get(reqId);
      if (!request) return;
      pending.delete(reqId);
      const { symbol } = request;
      const state = states.get(symbol);
      if (!state || results.has(symbol)) return;
      if (message.error) {
        completeSymbol(symbol, String(message.error.message || "Deriv history request failed."));
      } else if (message.msg_type === "history" && message.history) {
        const prices = message.history.prices || [];
        const times = message.history.times || [];
        const ticks = prices.map((price: unknown, i: number) => ({ quote: Number(price), epoch: Number(times[i]) }))
          .filter((tick: { quote: number; epoch: number }) => Number.isFinite(tick.quote) && tick.quote > 0 && Number.isInteger(tick.epoch) && tick.epoch > 0);
        state.ticks.push(...ticks);
        const oldestEpoch = ticks.length ? Math.min(...ticks.map(tick => tick.epoch)) : 0;
        if (ticks.length >= PAGE_SIZE && state.pages < MAX_PAGES && oldestEpoch > 1) requestPage(symbol, oldestEpoch - 1);
        else completeSymbol(symbol);
      } else {
        completeSymbol(symbol, "Unexpected Deriv history response.");
      }
    };
    ws.onerror = () => {
      if (!finished) {
        finished = true;
        clearTimeout(timeout);
        reject(new Error("Could not connect to Deriv public market-data WebSocket."));
      }
    };
    ws.onclose = () => { if (!finished && results.size > 0) finish(); };
  });
}
Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), {
      status: 405,
      headers: { "content-type": "application/json", allow: "POST" },
    });
  }

  const collectorToken = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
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
        failed++;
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

    return Response.json({
      status,
      symbols_requested: SYMBOLS.length,
      symbols_failed: failed,
      ticks_per_symbol_requested: TICKS_PER_SYMBOL,
      ticks_received: received,
      ticks_inserted: inserted,
      details,
    });
  } catch (error) {
    if (runId) {
      try {
        await rpc("finish_training_collection", {
          p_run_id: runId,
          p_status: "failed",
          p_error: String(error).slice(0, 1000),
        });
      } catch {}
    }
    return Response.json({
      error: "collection_failed",
      message: String(error).slice(0, 500),
    }, { status: 502 });
  }
});
