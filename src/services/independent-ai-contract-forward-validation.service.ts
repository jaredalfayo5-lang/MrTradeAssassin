/**
 * Chronological forward outcome monitor for contract-specific specialists.
 * Frozen candidates are settled against a later tick. Historical frequency is
 * never treated as a probability; this monitor grants no execution authority.
 */
import type { IndependentBotId } from './independent-ai-bots.service';
import type { IndependentContractAssessment } from './independent-ai-bot-contract-analysis.service';

export const INDEPENDENT_CONTRACT_VALIDATION_MIN_SAMPLES = 500;
export type IndependentContractValidationSummary = {
    botId: IndependentBotId; symbol: string; contractKey: string;
    settled: number; hits: number; misses: number; hitRate: number | null;
    lowerConfidenceBound: number | null;
    status: 'COLLECTING' | 'OBSERVATION_ONLY';
    executionAuthority: false;
};
type Pending = { key: string; botId: IndependentBotId; symbol: string; contractType: string; barrier?: string; issuedAt: number; referenceQuote: number };
type Stat = { settled: number; hits: number; misses: number };
type Store = { version: 1; pending: Pending[]; stats: Record<string, Stat>; lastTick: Record<string, number> };
const STORAGE_KEY = 'mrta_independent_contract_forward_validation_v1';
const empty = (): Store => ({ version: 1, pending: [], stats: {}, lastTick: {} });
let memory: Store | null = null;
const load = (): Store => {
    if (memory) return memory;
    try { const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); memory = parsed?.version === 1 ? parsed as Store : empty(); }
    catch { memory = empty(); }
    return memory;
};
const persist = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(load())); } catch { /* storage unavailable */ } };
const keyOf = (id: IndependentBotId, symbol: string, type: string, barrier?: string) => [id, symbol, type, barrier ?? ''].join('|');
const digitOf = (quote: number, pip: number) => Math.abs(Math.round(quote * 10 ** Math.max(0, Math.min(10, Math.floor(pip))))) % 10;

function didWin(item: Pending, quote: number, pip: number): boolean | null {
    if (!Number.isFinite(quote) || quote <= 0) return null;
    if (item.contractType === 'CALL') return quote > item.referenceQuote;
    if (item.contractType === 'PUT') return quote < item.referenceQuote;
    const digit = digitOf(quote, pip), barrier = Number(item.barrier);
    if (item.contractType === 'DIGITEVEN') return digit % 2 === 0;
    if (item.contractType === 'DIGITODD') return digit % 2 === 1;
    if (item.contractType === 'DIGITOVER') return Number.isFinite(barrier) ? digit > barrier : null;
    if (item.contractType === 'DIGITUNDER') return Number.isFinite(barrier) ? digit < barrier : null;
    if (item.contractType === 'DIGITMATCH') return Number.isFinite(barrier) ? digit === barrier : null;
    if (item.contractType === 'DIGITDIFF') return Number.isFinite(barrier) ? digit !== barrier : null;
    return null;
}
function wilsonLower(hits: number, total: number): number {
    if (!total) return 0;
    const z = 1.96, p = hits / total, denominator = 1 + z * z / total;
    return (p + z * z / (2 * total) - z * Math.sqrt((p * (1 - p) + z * z / (4 * total)) / total)) / denominator;
}

/** Settle previous tick's candidate, then freeze the current candidate for next tick. */
export function observeIndependentContractTick(
    assessment: IndependentContractAssessment, symbol: string, quote: number, tickTime: number, pipSize: number,
): void {
    if (assessment.status !== 'READY' || !Number.isFinite(quote) || !Number.isFinite(tickTime)) return;
    const state = load();
    const streamKey = symbol + '|' + assessment.botId;
    if (tickTime <= (state.lastTick[streamKey] || 0)) return;
    state.lastTick[streamKey] = tickTime;

    // A one-tick contract has exactly one outstanding forecast per bot/market.
    // Settle that forecast once, then optionally freeze the new candidate.
    const previousIndex = state.pending.findIndex(item => item.symbol === symbol && item.botId === assessment.botId);
    if (previousIndex >= 0) {
        const previous = state.pending[previousIndex];
        const outcome = tickTime > previous.issuedAt ? didWin(previous, quote, pipSize) : null;
        state.pending.splice(previousIndex, 1);
        if (outcome !== null) {
            const stats = state.stats[previous.key] || { settled: 0, hits: 0, misses: 0 };
            stats.settled += 1;
            if (outcome) stats.hits += 1; else stats.misses += 1;
            state.stats[previous.key] = stats;
        }
    }
    if (assessment.contractType) {
        const key = keyOf(assessment.botId, symbol, assessment.contractType, assessment.barrier);
        state.pending.push({ key, botId: assessment.botId, symbol, contractType: assessment.contractType, barrier: assessment.barrier, issuedAt: tickTime, referenceQuote: quote });
    }
    if (state.pending.length > 2500) state.pending.splice(0, state.pending.length - 2500);
    persist();
}

export function getIndependentContractValidation(botId: IndependentBotId, symbol: string, contractType: string, barrier?: string): IndependentContractValidationSummary {
    const key = keyOf(botId, symbol, contractType, barrier);
    const stats = load().stats[key] || { settled: 0, hits: 0, misses: 0 };
    return {
        botId, symbol, contractKey: contractType + (barrier === undefined ? '' : ':' + barrier),
        settled: stats.settled, hits: stats.hits, misses: stats.misses,
        hitRate: stats.settled ? stats.hits / stats.settled : null,
        lowerConfidenceBound: stats.settled ? wilsonLower(stats.hits, stats.settled) : null,
        status: stats.settled >= INDEPENDENT_CONTRACT_VALIDATION_MIN_SAMPLES ? 'OBSERVATION_ONLY' : 'COLLECTING',
        executionAuthority: false,
    };
}
/** Conservative evidence gate for a future proposal-bound demo executor.
 * This deliberately does not grant execution authority: the caller must still
 * verify the assigned contract, freshness, demo account, and live proposal.
 */
export function isIndependentContractEvidenceEligible(
    summary: IndependentContractValidationSummary,
    proposalBreakEven: number,
    requiredEdge = 0.03,
): boolean {
    if (summary.executionAuthority !== false) return false;
    if (summary.settled < INDEPENDENT_CONTRACT_VALIDATION_MIN_SAMPLES) return false;
    if (!Number.isFinite(proposalBreakEven) || proposalBreakEven <= 0 || proposalBreakEven >= 1) return false;
    if (!Number.isFinite(requiredEdge) || requiredEdge < 0) return false;
    const lowerBound = summary.lowerConfidenceBound;
    return lowerBound !== null && Number.isFinite(lowerBound) && lowerBound >= proposalBreakEven + requiredEdge;
}

export function resetIndependentContractValidation(): void {
    memory = empty();
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* storage unavailable */ }
}
