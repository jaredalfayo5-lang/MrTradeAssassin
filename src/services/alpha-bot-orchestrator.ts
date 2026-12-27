import type { TradeRecommendation } from '@/services/continuous-market-intelligence.service';
import {
    executeAlphaBotDemoTrade,
    reconcileAlphaBotDemoTrade,
    requestAlphaBotInference,
    reserveAlphaBotProposal,
    type AlphaBotContractFamily,
    type AlphaBotExecutionResult,
} from '@/services/alpha-bot-execution-client';
import type { AlphaBotServerSession } from '@/services/alpha-bot-session-client';

export type AlphaBotOrchestrationResult = {
    symbol: string;
    family: AlphaBotContractFamily;
    status: 'skipped' | 'held' | 'reserved' | 'opened' | 'reconciliation_required' | 'failed';
    reason: string;
    tradeId?: string;
};

const CONTRACT_FAMILY: Record<string, AlphaBotContractFamily> = {
    CALL: 'rise-fall',
    PUT: 'rise-fall',
    DIGITOVER: 'over-under',
    DIGITUNDER: 'over-under',
    DIGITEVEN: 'even-odd',
    DIGITODD: 'even-odd',
    DIGITMATCH: 'matches-differs',
    DIGITDIFF: 'matches-differs',
};
const activeCycles = new Set<string>();
const completedCandidates = new Set<string>();
const MAX_RECOMMENDATION_AGE_MS = 15_000;
const MAX_CANDIDATE_AGE_MS = 25_000;

export type AlphaBotOpportunityEvaluation = {
    symbol: string;
    family: AlphaBotContractFamily;
    contractType: string;
    status: 'model_candidate' | 'held' | 'skipped';
    probability?: number;
    modelVersion?: string;
    reason: string;
};

/**
 * Read-only model evaluation. This path requests signed inference only:
 * it never reserves a proposal, changes exposure, or submits a purchase.
 */
export async function evaluateAlphaBotOpportunities(input: {
    accessToken: string;
    accountId: string;
    session: AlphaBotServerSession;
    recommendations: TradeRecommendation[];
    now?: number;
}): Promise<AlphaBotOpportunityEvaluation[]> {
    const now = input.now ?? Date.now();
    const session = input.session;
    if (session.environment !== 'demo' || session.state !== 'running') return [];
    const heartbeat = Date.parse(String(session.heartbeat_at ?? ''));
    if (!Number.isFinite(heartbeat) || now - heartbeat > 60_000 || heartbeat > now + 5_000) return [];
    if (session.realized_pnl <= -session.stop_loss || session.realized_pnl >= session.target_profit) return [];

    const seen = new Set<string>();
    const recommendations = [...input.recommendations]
        .filter(item => item.qualified === true &&
            Number.isFinite(item.generatedAt) &&
            item.generatedAt <= now + 5_000 &&
            now - item.generatedAt <= MAX_RECOMMENDATION_AGE_MS &&
            CONTRACT_FAMILY[item.contractType] !== undefined)
        .sort((a, b) => b.score - a.score);
    const results: AlphaBotOpportunityEvaluation[] = [];

    for (const recommendation of recommendations) {
        const family = CONTRACT_FAMILY[recommendation.contractType];
        const key = recommendation.symbol + ':' + family;
        if (seen.has(key)) continue;
        seen.add(key);
        if (session.max_combined_exposure - session.open_exposure <= 0) {
            results.push({ symbol: recommendation.symbol, family, contractType: recommendation.contractType,
                status: 'skipped', reason: 'Session exposure limit is fully used.' });
            continue;
        }
        try {
            const candidate = await requestAlphaBotInference({
                accessToken: input.accessToken,
                accountId: input.accountId,
                sessionId: session.id,
                symbol: recommendation.symbol,
                family,
            });
            if (!candidate) {
                results.push({ symbol: recommendation.symbol, family, contractType: recommendation.contractType,
                    status: 'held', reason: 'The validated model returned HOLD.' });
                continue;
            }
            if (candidate.sessionId !== session.id || candidate.symbol !== recommendation.symbol ||
                candidate.family !== family || candidate.contractType !== recommendation.contractType ||
                !candidate.attestation || !candidateIsFresh(candidate.issuedAt, now) ||
                !Number.isFinite(candidate.probability) || candidate.probability < 0 || candidate.probability > 1) {
                results.push({ symbol: recommendation.symbol, family, contractType: recommendation.contractType,
                    status: 'held', reason: 'The signed model response failed contract, session, or freshness validation.' });
                continue;
            }
            results.push({ symbol: recommendation.symbol, family, contractType: recommendation.contractType,
                status: 'model_candidate', probability: candidate.probability,
                modelVersion: candidate.modelVersion, reason: 'Fresh signed model inference. Proposal, payout, expected value and risk checks have not run.' });
        } catch (error) {
            results.push({ symbol: recommendation.symbol, family, contractType: recommendation.contractType,
                status: 'held', reason: error instanceof Error ? error.message : 'Model evaluation unavailable.' });
        }
    }
    return results;
}

async function makeIdempotencyKey(attestation: string): Promise<string> {
    // Web Crypto is available in browsers and modern runtimes, but some Jest
    // jsdom environments do not expose SubtleCrypto. Keep the production
    // SHA-256 path and use a deterministic non-security fallback for tests.
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
        const digest = await subtle.digest('SHA-256', new TextEncoder().encode(attestation));
        const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        return 'alpha:' + hex;
    }
    const seeds = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
    const hashes = seeds.map((seed, index) => {
        let hash = seed >>> 0;
        for (let i = 0; i < attestation.length; i += 1) {
            hash ^= attestation.charCodeAt(i) + index;
            hash = Math.imul(hash, 0x01000193) >>> 0;
            hash ^= hash >>> 13;
        }
        return hash.toString(16).padStart(8, '0');
    });
    return 'alpha:' + hashes.join('');
}

function candidateIsFresh(issuedAt: number, now: number): boolean {
    return Number.isFinite(issuedAt) && issuedAt <= now + 5_000 && now - issuedAt <= MAX_CANDIDATE_AGE_MS;
}

/**
 * One guarded orchestration pass. The server remains authoritative for account,
 * session, probability, proposal, exposure and execution checks. A purchase is
 * never retried by this client.
 */
export async function processAlphaBotRecommendations(input: {
    accessToken: string;
    accountId: string;
    session: AlphaBotServerSession;
    recommendations: TradeRecommendation[];
    now?: number;
}): Promise<AlphaBotOrchestrationResult[]> {
    const now = input.now ?? Date.now();
    const session = input.session;
    if (session.environment !== 'demo' || session.state !== 'running') return [];
    const heartbeat = Date.parse(String(session.heartbeat_at ?? ''));
    if (!Number.isFinite(heartbeat) || now - heartbeat > 60_000 || heartbeat > now + 5_000) return [];
    if (session.realized_pnl <= -session.stop_loss || session.realized_pnl >= session.target_profit) return [];

    const cycleKey = session.id;
    if (activeCycles.has(cycleKey)) return [];
    activeCycles.add(cycleKey);
    const results: AlphaBotOrchestrationResult[] = [];
    try {
        const seen = new Set<string>();
        const recommendations = [...input.recommendations]
            .filter(item => item.qualified !== false && now - item.generatedAt >= 0 &&
                now - item.generatedAt <= MAX_RECOMMENDATION_AGE_MS &&
                CONTRACT_FAMILY[item.contractType] !== undefined)
            .sort((a, b) => b.score - a.score);

        for (const recommendation of recommendations) {
            const family = CONTRACT_FAMILY[recommendation.contractType];
            const key = session.id + ':' + recommendation.symbol + ':' + family;
            if (seen.has(key)) continue;
            seen.add(key);
            const availableExposure = session.max_combined_exposure - session.open_exposure;
            const stake = Math.min(session.max_stake, availableExposure);
            if (!Number.isFinite(stake) || stake <= 0) {
                results.push({ symbol: recommendation.symbol, family, status: 'skipped', reason: 'No remaining exposure capacity.' });
                continue;
            }
            try {
                const candidate = await requestAlphaBotInference({
                    accessToken: input.accessToken,
                    accountId: input.accountId,
                    sessionId: session.id,
                    symbol: recommendation.symbol,
                    family,
                });
                if (!candidate) {
                    results.push({ symbol: recommendation.symbol, family, status: 'held', reason: 'Server inference returned HOLD.' });
                    continue;
                }
                if (candidate.sessionId !== session.id || candidate.symbol !== recommendation.symbol ||
                    candidate.family !== family || candidate.contractType !== recommendation.contractType ||
                    !candidate.attestation || !candidateIsFresh(candidate.issuedAt, now)) {
                    results.push({ symbol: recommendation.symbol, family, status: 'held', reason: 'Server candidate did not match the fresh scanner contract.' });
                    continue;
                }

                const candidateKey = key + ':' + candidate.marketEpoch + ':' + candidate.contractType;
                if (completedCandidates.has(candidateKey)) continue;
                const idempotencyKey = await makeIdempotencyKey(candidate.attestation);
                const proposal = await reserveAlphaBotProposal({
                    accessToken: input.accessToken,
                    accountId: input.accountId,
                    sessionId: session.id,
                    symbol: candidate.symbol,
                    family,
                    direction: candidate.direction,
                    barrier: candidate.barrier,
                    stake,
                    currency: session.currency,
                    attestation: candidate.attestation,
                    idempotencyKey,
                });
                const reservation = proposal.reservation;
                if (!proposal.candidate.positiveExpectedValue || !reservation?.trade_id ||
                    reservation.status !== 'proposal_approved') {
                    results.push({ symbol: recommendation.symbol, family, status: 'held', reason: 'Fresh proposal did not produce an approved atomic reservation.' });
                    continue;
                }

                // Mark before invoking the purchase endpoint: even an ambiguous
                // network result must never cause this browser to submit another buy.
                completedCandidates.add(candidateKey);
                let execution: AlphaBotExecutionResult;
                try {
                    execution = await executeAlphaBotDemoTrade({
                        accessToken: input.accessToken,
                        accountId: input.accountId,
                        tradeId: reservation.trade_id,
                    });
                } catch (purchaseError) {
                    // A transport error after the purchase request is sent is ambiguous:
                    // the Deriv side may have accepted it. Reconcile the durable trade
                    // reservation, and never retry the purchase from this client.
                    await Promise.resolve().then(() => reconcileAlphaBotDemoTrade({
                        accessToken: input.accessToken,
                        accountId: input.accountId,
                        tradeId: reservation.trade_id,
                    })).catch(() => undefined);
                    results.push({
                        symbol: recommendation.symbol,
                        family,
                        status: 'reconciliation_required',
                        reason: 'Purchase request returned an ambiguous error; reconciliation was requested. No purchase retry is allowed.',
                        tradeId: reservation.trade_id,
                    });
                    continue;
                }
                if (execution.reconcileRequired) {
                    await Promise.resolve().then(() => reconcileAlphaBotDemoTrade({
                        accessToken: input.accessToken,
                        accountId: input.accountId,
                        tradeId: reservation.trade_id,
                    })).catch(() => undefined);
                    results.push({ symbol: recommendation.symbol, family, status: 'reconciliation_required',
                        reason: 'Purchase outcome is ambiguous; reconciliation was requested. No purchase retry is allowed.',
                        tradeId: reservation.trade_id });
                } else if (execution.purchased && execution.environment === 'demo') {
                    results.push({ symbol: recommendation.symbol, family, status: 'opened',
                        reason: 'Demo contract opened and recorded by the server.', tradeId: reservation.trade_id });
                } else {
                    results.push({ symbol: recommendation.symbol, family, status: 'reconciliation_required',
                        reason: 'Execution did not return a confirmed demo purchase; reconcile the ledger before proceeding.',
                        tradeId: reservation.trade_id });
                }
            } catch (error) {
                results.push({ symbol: recommendation.symbol, family, status: 'failed',
                    reason: error instanceof Error ? error.message : 'Alpha Bot orchestration failed.' });
            }
        }
    } finally {
        activeCycles.delete(cycleKey);
    }
    return results;
}
