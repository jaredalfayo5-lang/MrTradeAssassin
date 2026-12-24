/**
 * Local, advisory-only evaluation of specialist bias against subsequent market
 * movement. This measures directional alignment, not profitability or forecast
 * accuracy, and never grants signal or execution authority.
 */
import type { IndependentBotAnalysis, IndependentBotId } from './independent-ai-bots.service';

export const INDEPENDENT_AI_EVALUATION_HORIZONS = [1_000, 5_000, 15_000, 60_000] as const;
type Horizon = typeof INDEPENDENT_AI_EVALUATION_HORIZONS[number];
type Pending = { id: IndependentBotId; symbol: string; bias: 'UP' | 'DOWN'; referenceQuote: number; issuedAt: number; completed: Horizon[] };
type Stat = { observations: number; aligned: number; flat: number };
type Store = { version: 1; pending: Pending[]; stats: Record<string, Stat>; lastTick: Record<string, number> };
const STORAGE_KEY = 'mrta_independent_ai_observations_v1';
const emptyStore = (): Store => ({ version: 1, pending: [], stats: {}, lastTick: {} });
let store: Store | null = null;
let lastPersistAt = 0;

function loadStore(): Store {
    if (store) return store;
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        store = parsed?.version === 1 ? parsed as Store : emptyStore();
    } catch { store = emptyStore(); }
    return store;
}
function persist(now: number) {
    if (now - lastPersistAt < 10_000) return;
    lastPersistAt = now;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(loadStore())); } catch { /* Storage may be unavailable or full. */ }
}
const statKey = (id: IndependentBotId, horizon: Horizon) => id + ':' + horizon;

export function recordIndependentAIPerformance(analyses: IndependentBotAnalysis[], quote: number, tickTime: number, now = Date.now()): void {
    if (!Number.isFinite(quote) || quote <= 0 || !Number.isFinite(tickTime) || tickTime <= 0) return;
    const current = loadStore();
    const symbol = analyses[0]?.symbol;
    if (!symbol || tickTime <= (current.lastTick[symbol] || 0)) return;
    current.lastTick[symbol] = tickTime;

    const retained: Pending[] = [];
    for (const item of current.pending) {
        if (item.symbol !== symbol) { retained.push(item); continue; }
        for (const horizon of INDEPENDENT_AI_EVALUATION_HORIZONS) {
            if (item.completed.includes(horizon)) continue;
            const elapsed = tickTime - item.issuedAt;
            if (elapsed < horizon) continue;
            // If the browser/feed skipped the horizon by too much, discard it
            // rather than mislabel a later price as an earlier outcome.
            if (elapsed <= horizon + Math.max(2_000, horizon * 0.25)) {
                const key = statKey(item.id, horizon);
                const stat = current.stats[key] || (current.stats[key] = { observations: 0, aligned: 0, flat: 0 });
                const movement = quote - item.referenceQuote;
                if (Math.abs(movement) < 1e-12) stat.flat++;
                else {
                    stat.observations++;
                    if ((movement > 0 && item.bias === 'UP') || (movement < 0 && item.bias === 'DOWN')) stat.aligned++;
                }
            }
            item.completed.push(horizon);
        }
        if (item.completed.length < INDEPENDENT_AI_EVALUATION_HORIZONS.length) retained.push(item);
    }
    current.pending = retained;
    for (const analysis of analyses) {
        if (analysis.status !== 'READY' || (analysis.bias !== 'UP' && analysis.bias !== 'DOWN')) continue;
        current.pending.push({ id: analysis.id, symbol, bias: analysis.bias, referenceQuote: quote, issuedAt: tickTime, completed: [] });
    }
    if (current.pending.length > 10_000) current.pending.splice(0, current.pending.length - 10_000);
    persist(now);
}

export function getIndependentAIPerformance(id: IndependentBotId) {
    const current = loadStore();
    return INDEPENDENT_AI_EVALUATION_HORIZONS.map(horizon => {
        const stat = current.stats[statKey(id, horizon)] || { observations: 0, aligned: 0, flat: 0 };
        return {
            horizonMs: horizon,
            observations: stat.observations,
            aligned: stat.aligned,
            flat: stat.flat,
            alignmentRate: stat.observations ? stat.aligned / stat.observations : null,
        };
    });
}

/** Test-only reset; does not affect any trading history or execution controls. */
export function resetIndependentAIPerformanceForTests() {
    store = emptyStore();
    lastPersistAt = 0;
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* Ignore unavailable storage. */ }
}
