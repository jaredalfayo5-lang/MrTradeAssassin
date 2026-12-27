import { evaluateAlphaBotOpportunities, evaluateAlphaBotProposals, evaluateAlphaBotRisk, processAlphaBotRecommendations } from '../alpha-bot-orchestrator';
import {
    executeAlphaBotDemoTrade,
    previewAlphaBotProposal,
    reconcileAlphaBotDemoTrade,
    requestAlphaBotInference,
    reserveAlphaBotProposal,
} from '../alpha-bot-execution-client';
import type { AlphaBotServerSession } from '../alpha-bot-session-client';
import type { TradeRecommendation } from '../continuous-market-intelligence.service';

jest.mock('../alpha-bot-execution-client', () => ({
    executeAlphaBotDemoTrade: jest.fn(),
    previewAlphaBotProposal: jest.fn(),
    reconcileAlphaBotDemoTrade: jest.fn(),
    requestAlphaBotInference: jest.fn(),
    reserveAlphaBotProposal: jest.fn(),
}));

const now = Date.now();
const session: AlphaBotServerSession = {
    id: 'a2c9b4f2-0b1c-4a87-8b2f-cc4c27b2a6c1',
    state: 'running',
    environment: 'demo',
    currency: 'USD',
    stop_loss: 10,
    target_profit: 10,
    max_stake: 2,
    max_combined_exposure: 10,
    realized_pnl: 0,
    open_exposure: 0,
    revision: 1,
    stop_reason: null,
    started_at: new Date(now - 60_000).toISOString(),
    stopped_at: null,
    heartbeat_at: new Date(now).toISOString(),
    created_at: new Date(now - 60_000).toISOString(),
    updated_at: new Date(now).toISOString(),
};
const recommendation: TradeRecommendation = {
    symbol: 'R_10',
    displayName: 'Volatility 10',
    direction: 'RISE',
    contractType: 'CALL',
    duration: 1,
    durationUnit: 't',
    score: 90,
    quality: 'HIGH',
    entryPrice: 100,
    generatedAt: now,
    qualified: true,
    confirmations: [],
    invalidation: 'invalidated',
};
const candidate = {
    sessionId: session.id,
    symbol: 'R_10',
    family: 'rise-fall' as const,
    direction: 'rise',
    probability: 0.72,
    contractType: 'CALL',
    modelVersion: 'approved-v1',
    issuedAt: now,
    marketEpoch: 1900000000,
    attestation: 'signed-server-attestation',
};
const proposal = {
    candidate: { positiveExpectedValue: true },
    reservation: {
        created: true, trade_id: 'trade-uuid-1234', status: 'proposal_approved',
        stake_reserved: true, execution_authorized: false,
    },
    stakeReserved: true,
    executionAuthorized: false,
};

describe('Alpha Bot independent risk decision layer', () => {
    const positive = (symbol: string, expectedValue: number, stake = 2) => ({
        symbol, family: 'rise-fall' as const, contractType: 'CALL',
        status: 'positive_ev' as const, stake, expectedValue,
        modelProbability: 0.72, breakEvenProbability: 0.625, requiredProbability: 0.645,
        quoteReceivedAt: new Date(now).toISOString(), quoteExpiresAt: now + 30_000,
        reason: 'positive preview',
    });

    it('selects only the highest expected-value opportunity within per-trade and combined limits', () => {
        const result = evaluateAlphaBotRisk({
            session,
            proposals: [positive('R_25', 0.4), positive('R_10', 0.8)],
            now,
        });
        expect(result).toEqual([
            expect.objectContaining({ symbol: 'R_10', status: 'risk_eligible_for_review', stake: 2, projectedExposure: 2 }),
            expect.objectContaining({ symbol: 'R_25', status: 'risk_blocked' }),
        ]);
        expect(result[0].reason).toContain('not trade authorization');
    });

    it('blocks every candidate when stop-loss or target-profit boundary is reached', () => {
        const result = evaluateAlphaBotRisk({
            session: { ...session, realized_pnl: -10 },
            proposals: [positive('R_10', 0.8)],
            now,
        });
        expect(result[0].status).toBe('risk_blocked');
        expect(result[0].reason).toContain('boundary');
    });

    it('blocks candidates when remaining combined exposure is below stake', () => {
        const result = evaluateAlphaBotRisk({
            session: { ...session, open_exposure: 9 },
            proposals: [positive('R_10', 0.8)],
            now,
        });
        expect(result[0].status).toBe('risk_blocked');
        expect(result[0].remainingExposure).toBe(1);
    });

    it('blocks malformed session risk limits and stale heartbeat', () => {
        const malformed = evaluateAlphaBotRisk({
            session: { ...session, max_stake: Number.NaN },
            proposals: [positive('R_10', 0.8)],
            now,
        });
        const stale = evaluateAlphaBotRisk({
            session: { ...session, heartbeat_at: new Date(now - 70_000).toISOString() },
            proposals: [positive('R_10', 0.8)],
            now,
        });
        expect(malformed[0].status).toBe('risk_blocked');
        expect(stale[0].status).toBe('risk_blocked');
    });

    it('blocks expired quotes and stakes above the configured per-trade ceiling', () => {
        const expired = evaluateAlphaBotRisk({
            session,
            proposals: [{ ...positive('R_10', 0.8), quoteExpiresAt: now - 1 }],
            now,
        });
        const oversized = evaluateAlphaBotRisk({
            session,
            proposals: [positive('R_25', 0.8, 3)],
            now,
        });
        expect(expired[0].status).toBe('risk_blocked');
        expect(oversized[0].status).toBe('risk_blocked');
    });

    it('blocks quotes that no longer meet the independent probability margin', () => {
        const result = evaluateAlphaBotRisk({
            session,
            proposals: [{ ...positive('R_10', 0.8), modelProbability: 0.63 }],
            now,
        });
        expect(result[0].status).toBe('risk_blocked');
    });

    it('returns no risk candidates for negative-EV and held proposals', () => {
        const result = evaluateAlphaBotRisk({
            session,
            proposals: [
                { ...positive('R_10', 0.8), status: 'negative_ev' },
                { ...positive('R_25', 0.2), status: 'held' },
            ],
            now,
        });
        expect(result).toEqual([]);
    });
});

describe('Alpha Bot non-reserving proposal evaluation', () => {
    const modelEvaluation = {
        symbol: 'R_10',
        family: 'rise-fall' as const,
        contractType: 'CALL',
        status: 'model_candidate' as const,
        probability: 0.72,
        modelVersion: 'approved-v1',
        direction: 'rise',
        barrier: null,
        attestation: 'signed-server-attestation',
        reason: 'fresh inference',
    };
    const previewResult = {
        candidate: {
            symbol: 'R_10', family: 'rise-fall' as const, contractType: 'CALL',
            direction: 'rise', barrier: null, duration: 1 as const, durationUnit: 't' as const,
            currency: 'USD', stake: 2, proposalId: 'proposal-123', askPrice: 2,
            payout: 3.2, breakEvenProbability: 0.625, modelProbability: 0.72,
            modelVersion: 'approved-v1', expectedValue: 0.304, requiredProbability: 0.645,
            positiveExpectedValue: true, quoteReceivedAt: new Date(now).toISOString(),
            quoteExpiresAt: now + 30_000,
        },
        risk: {},
        reservation: null,
    };

    beforeEach(() => {
        jest.clearAllMocks();
        (previewAlphaBotProposal as jest.Mock).mockResolvedValue(previewResult);
    });

    it('checks live payout and expected value without reserving or purchasing', async () => {
        const result = await evaluateAlphaBotProposals({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            evaluations: [modelEvaluation],
        });
        expect(result).toEqual([expect.objectContaining({
            symbol: 'R_10', status: 'positive_ev', askPrice: 2, payout: 3.2,
            breakEvenProbability: 0.625, modelProbability: 0.72,
            expectedValue: 0.304, requiredProbability: 0.645,
        })]);
        expect(previewAlphaBotProposal).toHaveBeenCalledWith(expect.objectContaining({
            accountId: 'VRTC123456', sessionId: session.id, stake: 2,
            currency: 'USD', attestation: 'signed-server-attestation',
        }));
        expect(reserveAlphaBotProposal).not.toHaveBeenCalled();
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });

    it('holds a quote whose expected value does not match its price and payout', async () => {
        (previewAlphaBotProposal as jest.Mock).mockResolvedValueOnce({
            ...previewResult,
            candidate: { ...previewResult.candidate, expectedValue: 99 },
        });
        const result = await evaluateAlphaBotProposals({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            evaluations: [modelEvaluation],
        });
        expect(result[0].status).toBe('held');
        expect(reserveAlphaBotProposal).not.toHaveBeenCalled();
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });

    it('holds a response that unexpectedly contains a reservation', async () => {
        (previewAlphaBotProposal as jest.Mock).mockResolvedValueOnce({
            ...previewResult,
            reservation: { trade_id: 'unexpected-reservation', status: 'proposal_approved' },
        });
        const result = await evaluateAlphaBotProposals({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            evaluations: [modelEvaluation],
        });
        expect(result[0].status).toBe('held');
        expect(reserveAlphaBotProposal).not.toHaveBeenCalled();
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });
});

describe('Alpha Bot read-only opportunity evaluation', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        candidate.marketEpoch += 1;
        (requestAlphaBotInference as jest.Mock).mockResolvedValue({ ...candidate });
    });

    it('does not evaluate unless the server session is active demo with a fresh heartbeat', async () => {
        const result = await evaluateAlphaBotOpportunities({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session: { ...session, state: 'stopped' },
            recommendations: [{ ...recommendation, qualified: true }],
            now,
        });
        expect(result).toEqual([]);
        expect(requestAlphaBotInference).not.toHaveBeenCalled();
        expect(reserveAlphaBotProposal).not.toHaveBeenCalled();
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });

    it('does not request inference when the session has no exposure capacity', async () => {
        const result = await evaluateAlphaBotOpportunities({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session: { ...session, open_exposure: 10 },
            recommendations: [{ ...recommendation, qualified: true }],
            now,
        });
        expect(result[0].status).toBe('skipped');
        expect(requestAlphaBotInference).not.toHaveBeenCalled();
        expect(reserveAlphaBotProposal).not.toHaveBeenCalled();
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });

    it('evaluates fresh qualified opportunities without reserving or purchasing', async () => {
        const result = await evaluateAlphaBotOpportunities({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            recommendations: [{ ...recommendation, qualified: true }],
            now,
        });
        expect(result).toEqual([expect.objectContaining({
            symbol: 'R_10',
            status: 'model_candidate',
            probability: 0.72,
            modelVersion: 'approved-v1',
        })]);
        expect(requestAlphaBotInference).toHaveBeenCalledTimes(1);
        expect(reserveAlphaBotProposal).not.toHaveBeenCalled();
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });

    it('ignores WATCH, stale, and unsupported recommendations without side effects', async () => {
        const result = await evaluateAlphaBotOpportunities({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            recommendations: [
                { ...recommendation, qualified: false },
                { ...recommendation, symbol: 'R_25', generatedAt: now - 20_000 },
                { ...recommendation, symbol: 'R_50', contractType: 'UNKNOWN', qualified: true },
            ],
            now,
        });
        expect(result).toEqual([]);
        expect(requestAlphaBotInference).not.toHaveBeenCalled();
        expect(reserveAlphaBotProposal).not.toHaveBeenCalled();
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });

    it('rejects a model response for a different scanner contract', async () => {
        (requestAlphaBotInference as jest.Mock).mockResolvedValueOnce({ ...candidate, contractType: 'PUT' });
        const result = await evaluateAlphaBotOpportunities({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            recommendations: [{ ...recommendation, qualified: true }],
            now,
        });
        expect(result[0].status).toBe('held');
        expect(reserveAlphaBotProposal).not.toHaveBeenCalled();
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });
});

describe('Alpha Bot orchestration safety gates', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // Each test models a distinct market tick/epoch. The production
        // idempotency guard intentionally remembers already-processed epochs.
        candidate.marketEpoch += 1;
        (requestAlphaBotInference as jest.Mock).mockResolvedValue({ ...candidate });
        (previewAlphaBotProposal as jest.Mock).mockResolvedValue({
            candidate: {
                symbol: 'R_10', family: 'rise-fall', contractType: 'CALL', direction: 'rise',
                barrier: null, duration: 1, durationUnit: 't', currency: 'USD', stake: 2,
                proposalId: 'proposal-12345', askPrice: 2, payout: 3,
                breakEvenProbability: 2 / 3, modelProbability: 0.72, modelVersion: 'approved-v1',
                expectedValue: 0.16, requiredProbability: 2 / 3 + 0.02,
                positiveExpectedValue: true, quoteReceivedAt: new Date(now).toISOString(),
                quoteExpiresAt: now + 30_000,
            },
            reservation: null, stakeReserved: false, executionAuthorized: false, risk: {},
        });
        (reserveAlphaBotProposal as jest.Mock).mockResolvedValue(proposal);
        (executeAlphaBotDemoTrade as jest.Mock).mockResolvedValue({
            purchased: true, environment: 'demo', demoExecutionCompleted: true,
            status: 'open', contractId: '900000001', retryAllowed: false,
        });
    });

    it('does not scan unless the server session is active demo and heartbeat is fresh', async () => {
        await expect(processAlphaBotRecommendations({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session: { ...session, state: 'stopped' },
            recommendations: [recommendation],
            now,
        })).resolves.toEqual([]);
        expect(requestAlphaBotInference).not.toHaveBeenCalled();
    });

    it('never promotes WATCH-only recommendations to inference or execution', async () => {
        const result = await processAlphaBotRecommendations({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            recommendations: [{ ...recommendation, qualified: false }],
            now,
        });
        expect(result).toEqual([]);
        expect(requestAlphaBotInference).not.toHaveBeenCalled();
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });

    it('reserves and submits exactly one demo purchase after a matching signed candidate', async () => {
        const result = await processAlphaBotRecommendations({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            recommendations: [recommendation],
            now,
        });
        expect(reserveAlphaBotProposal).toHaveBeenCalledWith(expect.objectContaining({
            sessionId: session.id, family: 'rise-fall', direction: 'rise', stake: 2, currency: 'USD',
        }));
        expect(executeAlphaBotDemoTrade).toHaveBeenCalledTimes(1);
        expect(result[0].status).toBe('opened');
    });

    it('does not execute if the server candidate disagrees with the scanner contract', async () => {
        (requestAlphaBotInference as jest.Mock).mockResolvedValueOnce({ ...candidate, contractType: 'PUT' });
        const result = await processAlphaBotRecommendations({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            recommendations: [recommendation],
            now,
        });
        expect(result[0].status).toBe('held');
        expect(reserveAlphaBotProposal).not.toHaveBeenCalled();
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });

    it('does not purchase without an atomic approved reservation', async () => {
        (reserveAlphaBotProposal as jest.Mock).mockResolvedValueOnce({
            candidate: { positiveExpectedValue: true },
            reservation: { trade_id: 'trade-uuid-1234', status: 'rejected' },
        });
        const result = await processAlphaBotRecommendations({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            recommendations: [recommendation],
            now,
        });
        expect(result[0].status).toBe('held');
        expect(executeAlphaBotDemoTrade).not.toHaveBeenCalled();
    });

    it('reconciles a thrown purchase transport error and never retries the purchase', async () => {
        (executeAlphaBotDemoTrade as jest.Mock).mockRejectedValueOnce(new Error('network timeout'));
        const result = await processAlphaBotRecommendations({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            recommendations: [recommendation],
            now,
        });
        expect(executeAlphaBotDemoTrade).toHaveBeenCalledTimes(1);
        expect(reconcileAlphaBotDemoTrade).toHaveBeenCalledTimes(1);
        expect(reconcileAlphaBotDemoTrade).toHaveBeenCalledWith(expect.objectContaining({
            tradeId: 'trade-uuid-1234',
        }));
        expect(result[0].status).toBe('reconciliation_required');
        expect(result[0].tradeId).toBe('trade-uuid-1234');
    });

    it('preserves the ambiguous result even if reconciliation throws synchronously', async () => {
        (executeAlphaBotDemoTrade as jest.Mock).mockRejectedValueOnce(new Error('network timeout'));
        (reconcileAlphaBotDemoTrade as jest.Mock).mockImplementationOnce(() => {
            throw new Error('reconciliation client unavailable');
        });
        const result = await processAlphaBotRecommendations({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            recommendations: [recommendation],
            now,
        });
        expect(executeAlphaBotDemoTrade).toHaveBeenCalledTimes(1);
        expect(reconcileAlphaBotDemoTrade).toHaveBeenCalledTimes(1);
        expect(result[0].status).toBe('reconciliation_required');
        expect(result[0].tradeId).toBe('trade-uuid-1234');
    });

    it('requests reconciliation on an ambiguous purchase outcome and never retries purchase', async () => {
        (executeAlphaBotDemoTrade as jest.Mock).mockResolvedValueOnce({
            purchased: false, reconcileRequired: true, retryAllowed: false,
        });
        const result = await processAlphaBotRecommendations({
            accessToken: 'deriv-demo-token-valid-length-12345',
            accountId: 'VRTC123456',
            session,
            recommendations: [recommendation],
            now,
        });
        expect(reconcileAlphaBotDemoTrade).toHaveBeenCalledTimes(1);
        expect(executeAlphaBotDemoTrade).toHaveBeenCalledTimes(1);
        expect(result[0].status).toBe('reconciliation_required');
    });
});
