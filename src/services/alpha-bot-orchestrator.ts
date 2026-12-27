import type { TradeRecommendation } from '@/services/continuous-market-intelligence.service';
import {
    executeAlphaBotDemoTrade,
    previewAlphaBotProposal,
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
    issuedAt?: number;
    marketEpoch?: number;
    modelVersion?: string;
    direction?: string;
    barrier?: string | null;
    attestation?: string;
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
                issuedAt: candidate.issuedAt, marketEpoch: candidate.marketEpoch,
                modelVersion: candidate.modelVersion, direction: candidate.direction, barrier: candidate.barrier ?? null,
                attestation: candidate.attestation,
                reason: 'Fresh signed model inference. Proposal, payout, expected value and risk checks have not run.' });
        } catch (error) {
            results.push({ symbol: recommendation.symbol, family, contractType: recommendation.contractType,
                status: 'held', reason: error instanceof Error ? error.message : 'Model evaluation unavailable.' });
        }
    }
    return results;
}

export type AlphaBotProposalEvaluation = {
    symbol: string;
    family: AlphaBotContractFamily;
    contractType: string;
    status: 'positive_ev' | 'negative_ev' | 'held';
    askPrice?: number;
    payout?: number;
    stake?: number;
    breakEvenProbability?: number;
    modelProbability?: number;
    expectedValue?: number;
    requiredProbability?: number;
    quoteReceivedAt?: string;
    quoteExpiresAt?: number | string | null;
    reason: string;
};

function proposalExpiryMs(value: number | string | null): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value < 10_000_000_000 ? value * 1000 : value;
    if (typeof value === 'string' && value.trim()) {
        const numeric = Number(value);
        if (Number.isFinite(numeric)) return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}
/**
 * Independently checks a live Deriv proposal and payout. The preview action
 * does not create a risk reservation and cannot authorize a purchase.
 */
export async function evaluateAlphaBotProposals(input: {
    accessToken: string;
    accountId: string;
    session: AlphaBotServerSession;
    evaluations: AlphaBotOpportunityEvaluation[];
}): Promise<AlphaBotProposalEvaluation[]> {
    const { session } = input;
    if (session.environment !== 'demo' || session.state !== 'running') return [];
    const heartbeat = Date.parse(String(session.heartbeat_at ?? ''));
    const now = Date.now();
    if (!Number.isFinite(heartbeat) || now - heartbeat > 60_000 || heartbeat > now + 5_000) return [];
    if (session.realized_pnl <= -session.stop_loss || session.realized_pnl >= session.target_profit) return [];
    const availableExposure = session.max_combined_exposure - session.open_exposure;
    const stake = Math.min(session.max_stake, availableExposure);
    if (!Number.isFinite(stake) || stake <= 0) return [];

    const results: AlphaBotProposalEvaluation[] = [];
    for (const evaluation of input.evaluations) {
        if (evaluation.status !== 'model_candidate' || !evaluation.attestation ||
            !evaluation.direction || !Number.isFinite(evaluation.probability)) continue;
        try {
            const preview = await previewAlphaBotProposal({
                accessToken: input.accessToken,
                accountId: input.accountId,
                sessionId: session.id,
                symbol: evaluation.symbol,
                family: evaluation.family,
                direction: evaluation.direction,
                barrier: evaluation.barrier,
                stake,
                currency: session.currency,
                attestation: evaluation.attestation,
            });
            const quote = preview.candidate;
            const quoteReceivedAt = Date.parse(quote.quoteReceivedAt);
            const expiryAt = proposalExpiryMs(quote.quoteExpiresAt);
            const quoteAge = Date.now() - quoteReceivedAt;
            const valid = quote.symbol === evaluation.symbol && quote.family === evaluation.family &&
                quote.contractType === evaluation.contractType && quote.stake === stake &&
                quote.currency === session.currency && quote.duration === 1 && quote.durationUnit === 't' &&
                Number.isFinite(quote.askPrice) && quote.askPrice > 0 &&
                Number.isFinite(quote.payout) && quote.payout > quote.askPrice &&
                Number.isFinite(quote.modelProbability) && quote.modelProbability > 0 && quote.modelProbability < 1 &&
                Math.abs(quote.modelProbability - (evaluation.probability ?? -1)) < 1e-8 &&
                Number.isFinite(quote.breakEvenProbability) &&
                Math.abs(quote.breakEvenProbability - quote.askPrice / quote.payout) < 1e-8 &&
                Number.isFinite(quote.expectedValue) &&
                Math.abs(quote.expectedValue - (quote.modelProbability * quote.payout - quote.askPrice)) < 1e-8 &&
                Number.isFinite(quote.requiredProbability) &&
                quote.requiredProbability >= quote.breakEvenProbability + 0.02 - 1e-8 &&
                Number.isFinite(quoteReceivedAt) && quoteAge >= -5_000 && quoteAge <= 10_000 &&
                expiryAt !== null && expiryAt > Date.now() && preview.reservation === null;
            if (!valid || preview.reservation !== null) {
                results.push({ symbol: evaluation.symbol, family: evaluation.family,
                    contractType: evaluation.contractType, status: 'held',
                    reason: 'Proposal response failed independent payout, contract, EV, or no-reservation validation.' });
                continue;
            }
            const positive = quote.positiveExpectedValue === true &&
                quote.expectedValue > 0 && quote.modelProbability >= quote.requiredProbability;
            results.push({
                symbol: evaluation.symbol, family: evaluation.family, contractType: evaluation.contractType,
                status: positive ? 'positive_ev' : 'negative_ev',
                askPrice: quote.askPrice, payout: quote.payout, stake: quote.stake,
                breakEvenProbability: quote.breakEvenProbability,
                modelProbability: quote.modelProbability, expectedValue: quote.expectedValue,
                requiredProbability: quote.requiredProbability, quoteReceivedAt: quote.quoteReceivedAt,
                quoteExpiresAt: quote.quoteExpiresAt,
                reason: positive
                    ? 'Live one-tick proposal passes server expected-value threshold. No stake is reserved and no purchase is authorized.'
                    : 'Live proposal does not meet the required probability and positive expected-value threshold.',
            });
        } catch (error) {
            results.push({ symbol: evaluation.symbol, family: evaluation.family,
                contractType: evaluation.contractType, status: 'held',
                reason: error instanceof Error ? error.message : 'Proposal preview unavailable.' });
        }
    }
    return results;
}

export type AlphaBotRiskDecision = {
    symbol: string;
    family: AlphaBotContractFamily;
    status: 'risk_eligible_for_review' | 'risk_blocked';
    stake: number;
    projectedExposure: number;
    remainingExposure: number;
    reason: string;
};

/**
 * Conservative, read-only risk gate. It ranks positive-EV proposal previews,
 * permits at most one candidate for subsequent server-side reservation review,
 * and never reserves exposure or authorizes execution.
 */
export function evaluateAlphaBotRisk(input: {
    session: AlphaBotServerSession;
    proposals: AlphaBotProposalEvaluation[];
    now?: number;
}): AlphaBotRiskDecision[] {
    const { session } = input;
    const now = input.now ?? Date.now();
    const heartbeat = Date.parse(String(session.heartbeat_at ?? ''));
    const limits = [session.stop_loss, session.target_profit, session.max_stake,
        session.max_combined_exposure, session.realized_pnl, session.open_exposure];
    if (session.environment !== 'demo' || session.state !== 'running' ||
        !Number.isFinite(heartbeat) || now - heartbeat > 60_000 || heartbeat > now + 5_000 ||
        !limits.every(Number.isFinite) || session.stop_loss <= 0 || session.target_profit <= 0 ||
        session.max_stake <= 0 || session.max_combined_exposure <= 0 ||
        session.open_exposure < 0 || session.max_stake > session.max_combined_exposure) {
        return input.proposals.filter(item => item.status === 'positive_ev').map(item => ({
            symbol: item.symbol, family: item.family, status: 'risk_blocked',
            stake: item.stake ?? 0, projectedExposure: session.open_exposure,
            remainingExposure: 0, reason: 'Session state, heartbeat, or configured risk limits are invalid.',
        }));
    }
    if (session.realized_pnl <= -session.stop_loss || session.realized_pnl >= session.target_profit) {
        return input.proposals.filter(item => item.status === 'positive_ev').map(item => ({
            symbol: item.symbol, family: item.family, status: 'risk_blocked',
            stake: item.stake ?? 0, projectedExposure: session.open_exposure,
            remainingExposure: Math.max(0, session.max_combined_exposure - session.open_exposure),
            reason: 'Session stop-loss or target-profit boundary has been reached.',
        }));
    }

    const remaining = session.max_combined_exposure - session.open_exposure;
    const candidates = input.proposals
        .filter(item => item.status === 'positive_ev')
        .sort((a, b) => (b.expectedValue ?? -Infinity) - (a.expectedValue ?? -Infinity) ||
            a.symbol.localeCompare(b.symbol));
    const decisions: AlphaBotRiskDecision[] = [];
    for (let index = 0; index < candidates.length; index += 1) {
        const item = candidates[index];
        const stake = item.stake ?? NaN;
        const quoteReceivedAt = Date.parse(item.quoteReceivedAt ?? '');
        const quoteAge = now - quoteReceivedAt;
        const expiryAt = proposalExpiryMs(item.quoteExpiresAt ?? null);
        const probabilityValid = Number.isFinite(item.modelProbability) &&
            Number.isFinite(item.requiredProbability) &&
            Number.isFinite(item.breakEvenProbability) &&
            (item.modelProbability ?? 0) >= (item.requiredProbability ?? 1) &&
            (item.requiredProbability ?? 1) >= (item.breakEvenProbability ?? 1) + 0.02 - 1e-8;
        const quoteFresh = Number.isFinite(quoteReceivedAt) && quoteAge >= -5_000 &&
            quoteAge <= 10_000 && expiryAt !== null && expiryAt > now;
        const validStake = Number.isFinite(stake) && stake > 0 && stake <= session.max_stake &&
            stake <= remaining && Number.isFinite(item.expectedValue) && (item.expectedValue ?? 0) > 0 &&
            probabilityValid && quoteFresh;
        const firstEligible = index === 0 && validStake;
        decisions.push({
            symbol: item.symbol,
            family: item.family,
            status: firstEligible ? 'risk_eligible_for_review' : 'risk_blocked',
            stake: Number.isFinite(stake) ? stake : 0,
            projectedExposure: session.open_exposure + (firstEligible ? stake : 0),
            remainingExposure: Math.max(0, remaining - (firstEligible ? stake : 0)),
            reason: firstEligible
                ? 'Passes configured session limits as the single highest-EV candidate. Server atomic reservation is still required; this is not trade authorization.'
                : !validStake
                    ? 'Stake, exposure, quote freshness, expiry, probability margin, or positive expected-value checks failed.'
                    : 'Another higher-ranked candidate is already selected. Only one candidate may proceed to server reservation review at a time.',
        });
    }
    return decisions;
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
    try {
        // Reuse the exact same inference, proposal-preview and independent risk
        // checks displayed in the dashboard. No reservation is attempted until
        // one candidate passes all three read-only stages.
        const opportunities = await evaluateAlphaBotOpportunities({
            accessToken: input.accessToken,
            accountId: input.accountId,
            session,
            recommendations: input.recommendations,
            now,
        });
        const proposals = await evaluateAlphaBotProposals({
            accessToken: input.accessToken,
            accountId: input.accountId,
            session,
            evaluations: opportunities,
        });
        const decisions = evaluateAlphaBotRisk({ session, proposals, now });
        const eligible = decisions.find(item => item.status === 'risk_eligible_for_review');
        if (!eligible) {
            return [
                ...opportunities.filter(item => item.status !== 'model_candidate').map(item => ({
                    symbol: item.symbol, family: item.family, status: item.status === 'skipped' ? 'skipped' as const : 'held' as const,
                    reason: item.reason,
                })),
                ...proposals.map(item => ({
                    symbol: item.symbol, family: item.family,
                    status: item.status === 'positive_ev' ? 'held' as const : 'skipped' as const,
                    reason: decisions.find(decision => decision.symbol === item.symbol)?.reason ?? item.reason,
                })),
            ];
        }

        const evaluation = opportunities.find(item => item.symbol === eligible.symbol &&
            item.family === eligible.family && item.status === 'model_candidate');
        const proposalPreview = proposals.find(item => item.symbol === eligible.symbol &&
            item.family === eligible.family && item.status === 'positive_ev');
        if (!evaluation?.attestation || !evaluation.direction || !proposalPreview?.stake) {
            return [{ symbol: eligible.symbol, family: eligible.family, status: 'held',
                reason: 'Risk candidate lost its signed inference or proposal linkage before reservation.' }];
        }

        const candidateKey = session.id + ':' + evaluation.symbol + ':' + evaluation.family + ':' +
            String(evaluation.marketEpoch ?? evaluation.issuedAt ?? now) + ':' + evaluation.contractType;
        if (completedCandidates.has(candidateKey)) {
            return [{ symbol: eligible.symbol, family: eligible.family, status: 'skipped',
                reason: 'This exact signed market opportunity has already been submitted or marked for reconciliation.' }];
        }

        const idempotencyKey = await makeIdempotencyKey(evaluation.attestation);
        const reservation = await reserveAlphaBotProposal({
            accessToken: input.accessToken,
            accountId: input.accountId,
            sessionId: session.id,
            symbol: evaluation.symbol,
            family: evaluation.family,
            direction: evaluation.direction,
            barrier: evaluation.barrier,
            stake: proposalPreview.stake,
            currency: session.currency,
            attestation: evaluation.attestation,
            idempotencyKey,
        });
        const reservedTrade = reservation.reservation;
        if (!reservedTrade?.trade_id || reservedTrade.status !== 'proposal_approved' ||
            reservedTrade.stake_reserved !== true || reservedTrade.execution_authorized !== false ||
            reservation.executionAuthorized !== false) {
            return [{ symbol: eligible.symbol, family: eligible.family, status: 'held',
                reason: 'Server reservation did not return an exact, non-authorized approved reservation.' }];
        }

        // Set the in-memory duplicate guard before the single execution call.
        // The durable server ledger and no-retry purchase transition remain
        // authoritative across reloads and concurrent browser tabs.
        completedCandidates.add(candidateKey);
        let execution: AlphaBotExecutionResult;
        try {
            execution = await executeAlphaBotDemoTrade({
                accessToken: input.accessToken,
                accountId: input.accountId,
                tradeId: reservedTrade.trade_id,
            });
        } catch (purchaseError) {
            const message = purchaseError instanceof Error ? purchaseError.message : '';
            if (message === 'demo_execution_disabled') {
                return [{ symbol: eligible.symbol, family: eligible.family, status: 'held',
                    reason: 'Server execution kill-switch is disabled. The unsubmitted reservation was instructed to release; no purchase was attempted.' ,
                    tradeId: reservedTrade.trade_id }];
            }
            // A transport or ambiguous server error after the request is sent
            // must be reconciled, never retried.
            await Promise.resolve().then(() => reconcileAlphaBotDemoTrade({
                accessToken: input.accessToken,
                accountId: input.accountId,
                tradeId: reservedTrade.trade_id,
            })).catch(() => undefined);
            return [{ symbol: eligible.symbol, family: eligible.family, status: 'reconciliation_required',
                reason: 'Purchase outcome is ambiguous; reconciliation was requested. No purchase retry is allowed.',
                tradeId: reservedTrade.trade_id }];
        }

        if (execution.reconcileRequired) {
            await Promise.resolve().then(() => reconcileAlphaBotDemoTrade({
                accessToken: input.accessToken,
                accountId: input.accountId,
                tradeId: reservedTrade.trade_id,
            })).catch(() => undefined);
            return [{ symbol: eligible.symbol, family: eligible.family, status: 'reconciliation_required',
                reason: 'Purchase outcome is ambiguous; reconciliation was requested. No purchase retry is allowed.',
                tradeId: reservedTrade.trade_id }];
        }
        if (execution.purchased && execution.environment === 'demo' &&
            execution.demoExecutionCompleted === true && execution.status === 'open' &&
            typeof execution.contractId === 'string' && execution.contractId.length > 0 &&
            execution.retryAllowed === false) {
            return [{ symbol: eligible.symbol, family: eligible.family, status: 'opened',
                reason: 'Demo contract opened and recorded by the server.', tradeId: reservedTrade.trade_id }];
        }
        return [{ symbol: eligible.symbol, family: eligible.family, status: 'reconciliation_required',
            reason: 'Execution did not return a confirmed demo purchase; reconcile the ledger before proceeding.',
            tradeId: reservedTrade.trade_id }];
    } finally {
        activeCycles.delete(cycleKey);
    }
}
