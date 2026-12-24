/**
 * Chronological forward validation for the 15 contract-specific specialists.
 *
 * Predictions are frozen at tick t and resolved only when a later tick arrives.
 * This browser-local monitor is deliberately advisory: it does not manufacture
 * calibrated probabilities, approve trading, or connect to Deriv purchase calls.
 */
import type { IndependentBotId } from './independent-ai-bots.service';
import type { IndependentContractAssessment } from './independent-ai-bot-contract-analysis.service';

export const INDEPENDENT_CONTRACT_VALIDATION_MIN_SAMPLES = 500;
export const INDEPENDENT_CONTRACT_VALIDATION_MAX_PENDING = 2500;

export type IndependentContractValidationStatus = 'COLLECTING' | 'NOT_QUALIFIED' | 'OBSERVATION_ONLY';
export type IndependentContractValidationSummary = {
    botId: IndependentBotId;
    symbol: string;
    contractKey: string;
    settled: number;
    hits: number;
    misses: number;
    brierScore: number | null;
    hitRate: number | null;
    lowerConfidenceBound: number | null;
    status: IndependentContractValidationStatus;
    executionAuthority: false;
};
type Pending = {
    key: string;
    botId: IndependentBotId;
    symbol: string;
    contractType: string;
    barrier?: string;
    probability: number;
    issuedAt: number;
    referenceQuote: number;
    referenceDigit: number;
};
type Stat = { settled: number; hits: number; misses: number; brierSum: number };
type Store = { version: 1; pending: Pending[]; stats: Record<string, Stat>; lastTick: Record<string, number> };
const STORAGE_KEY = 'mrta_independent_contract_forward_validation_v1';
const empty = (): Store => ({ version: 1, pending: [], stats: {}, lastTick: {} });
let memory: Store | null = null;
const load = (): Store => {
    if (memory) return memory;
    try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        memory = parsed?.version === 1 ? parsed as Store : empty();
    } catch { memory = empty(); }
    return memory;
};
const persist = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(load())); } catch { /* local storage unavailable */ } };
const keyOf = (botId: IndependentBotId, symbol: string, contractType: string, barrier?: string) => [botId, symbol, contractType, barrier ?? ''].join('|');
const lastDigit = (quote: number, pipSize: number) => Math.abs(Math.round(quote * 10 ** Math.max(0, Math.min(10, Math.floor(pipSize))))) % 10;

function didContractWin(item: Pending, quote: number, pipSize: number): boolean | null {
    if (!Number.isFinite(quote) || quote <= 0) return null;
    if (item.contractType === 'CALL') return quote > item.referenceQuote;
    if (item.contractType === 'PUT') return quote < item.referenceQuote;
    const digit = lastDigit(quote, pipSize);
    const barrier = Number(item.barrier);
    if (item.contractType === 'DIGITEVEN') return digit % 2 === 0;
    if (item.contractType === 'DIGITODD') return digit % 2 === 1;
    if (item.contractType === 'DIGITOVER') return Number.isFinite(barrier) ? digit > barrier : null;
    if (item.contractType === 'DIGITUNDER') return Number.isFinite(barrier) ? digit < barrier : null;
    if (item.contractType === 'DIGITMATCH') return Number.isFinite(barrier) ? digit === barrier : null;
    if (item.contractType === 'DIGITDIFF') return Number.isFinite(barrier) ? digit !== barrier : null;
    return null;
}

/** Record one frozen candidate and settle the prior candidate on the next fresh tick. */
export function observeIndependentContractTick(
    assessment: IndependentContractAssessment,
    symbol: string,
    quote: number,
    tickTime: number,
    pipSize: number,
): void {
    if (!assessment.contractType || assessment.status !== 'READY' || !Number.isFinite(quote) || !Number.isFinite(tickTime)) return;
    const store = load();
    const streamKey = symbol;
    if (tickTime <= (store.lastTick[streamKey] || 0)) return;
    store.lastTick[streamKey] = tickTime;

    const pending = store.pending.filter(item => item.symbol === symbol && item.botId === assessment.botId);
    for (const item of pending) {
        const won = didContractWin(item, quote, pipSize);
        if (won === null || tickTime <= item.issuedAt) continue;
        const stats = store.stats[item.key] || { settled: 0, hits: 0, misses: 0, brierSum: 0 };
        stats.settled += 1;
        if (won) stats.hits += 1; else stats.misses += 1;
        stats.brierSum += (item.probability - (won ? 1 : 0)) ** 2;
        store.stats[item.key] = stats;
        store.pending = store.pending.filter(candidate => candidate !== item);
    }

    // Candidate frequency is retained as a score only; it is not promoted to
    // probability and this monitor cannot authorize a purchase.
    const probability = assessment.empiricalFrequency;
    if (probability !== null && probability > 0 && probability < 1) {
        const contractKey = keyOf(assessment.botId, symbol, assessment.contractType, assessment.barrier);
        store.pending.push({
            key: contractKey, botId: assessment.botId, symbol, contractType: assessment.contractType,
            barrier: assessment.barrier, probability, issuedAt: tickTime, referenceQuote: quote,
            referenceDigit: lastDigit(quote, pipSize),
        });
        if (store.pending.length > INDEPENDENT_CONTRACT_VALIDATION_MAX_PENDING) {
            store.pending.splice(0, store.pending.length - INDEPENDENT_CONTRACT_VALIDATION_MAX_PENDING);
        }
    }
    persist();
}

function wilsonLowerBound(hits: number, total: number): number {
    if (!total) return 0;
    const z = 1.96;
    const p = hits / total;
    const denominator = 1 + z * z / total;
    const centre = p + z * z / (2 * total);
    const margin = z * Math.sqrt((p * (1 - p) + z * z / (4 * total)) / total);
    return (centre - margin) / denominator;
}

export function getIndependentContractValidation(
    botId: IndependentBotId,
    symbol: string,
    contractType: string,
    barrier?: string,
): IndependentContractValidationSummary {
    const key = keyOf(botId, symbol, contractType, barrier);
    const stats = load().stats[key] || { settled: 0, hits: 0, misses: 0, brierSum: 0 };
    const lower = stats.settled ? wilsonLowerBound(stats.hits, stats.settled) : null;
    return {
        botId, symbol, contractKey: contractType + (barrier === undefined ? '' : ':' + barrier),
        settled: stats.settled, hits: stats.hits, misses: stats.misses,
        brierScore: stats.settled ? stats.brierSum / stats.settled : null,
        hitRate: stats.settled ? stats.hits / stats.settled : null,
        lowerConfidenceBound: lower,
        status: stats.settled < INDEPENDENT_CONTRACT_VALIDATION_MIN_SAMPLES ? 'COLLECTING' : 'NOT_QUALIFIED',
        executionAuthority: false,
    };
}

export function resetIndependentContractValidation(): void {
    memory = empty();
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* local storage unavailable */ }
}
