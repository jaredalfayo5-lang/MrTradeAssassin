import {
    executeAlphaBotDemoTrade,
    requestAlphaBotInference,
    reserveAlphaBotProposal,
} from '../alpha-bot-execution-client';

const accessToken = 'deriv-demo-access-token-with-valid-length';
const accountId = 'VRTC123456';
const sessionId = 'a2c9b4f2-0b1c-4a87-8b2f-cc4c27b2a6c1';

describe('Alpha Bot execution client', () => {
    const originalFetch = global.fetch;

    beforeEach(() => {
        global.fetch = jest.fn();
    });

    afterEach(() => {
        global.fetch = originalFetch;
        jest.restoreAllMocks();
    });

    it('returns only a server-signed candidate and preserves HOLD as null', async () => {
        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: true,
            json: async () => ({ status: 'candidate', candidate: {
                sessionId, symbol: 'R_10', family: 'rise-fall', direction: 'rise',
                probability: 0.71, contractType: 'CALL', modelVersion: 'approved-v1',
                issuedAt: Date.now(), marketEpoch: 1900000000, attestation: 'signed.payload',
            } }),
        });
        const candidate = await requestAlphaBotInference({
            accessToken, accountId, sessionId, symbol: 'R_10', family: 'rise-fall',
        });
        expect(candidate?.attestation).toBe('signed.payload');
        expect(global.fetch).toHaveBeenCalledTimes(1);

        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: true,
            json: async () => ({ status: 'hold' }),
        });
        await expect(requestAlphaBotInference({
            accessToken, accountId, sessionId, symbol: 'R_10', family: 'rise-fall',
        })).resolves.toBeNull();
    });

    it('rejects invalid stake and idempotency keys before any network request', async () => {
        const input = {
            accessToken, accountId, sessionId, symbol: 'R_10' as const,
            family: 'rise-fall' as const, direction: 'rise', stake: 0, currency: 'USD',
            attestation: 'signed.payload', idempotencyKey: 'short',
        };
        await expect(reserveAlphaBotProposal(input)).rejects.toThrow('invalid_stake');
        await expect(reserveAlphaBotProposal({ ...input, stake: 1 })).rejects.toThrow('invalid_idempotency_key');
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('requires exact one-tick quote economics and an explicitly non-authorized atomic reservation', async () => {
        const quoteExpiresAt = Date.now() + 60_000;
        const response = {
            candidate: {
                symbol: 'R_10', family: 'rise-fall', contractType: 'CALL', direction: 'rise',
                barrier: null, duration: 1, durationUnit: 't', currency: 'USD', stake: 1,
                proposalId: 'proposal-12345', askPrice: 2, payout: 4,
                breakEvenProbability: 0.5, modelProbability: 0.8, modelVersion: 'approved-v1',
                expectedValue: 1.2, requiredProbability: 0.52, positiveExpectedValue: true,
                quoteReceivedAt: new Date().toISOString(), quoteExpiresAt,
            },
            reservation: {
                created: true, trade_id: sessionId, status: 'proposal_approved',
                stake_reserved: true, execution_authorized: false,
            },
            stakeReserved: true, executionAuthorized: false,
        };
        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: true, json: async () => response,
        });
        const result = await reserveAlphaBotProposal({
            accessToken, accountId, sessionId, symbol: 'R_10', family: 'rise-fall',
            direction: 'rise', stake: 1, currency: 'USD', attestation: 'signed.payload',
            idempotencyKey: 'alpha:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        });
        expect(result.reservation?.execution_authorized).toBe(false);
        expect(global.fetch).toHaveBeenCalledTimes(1);

        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: true, json: async () => ({
                ...response, executionAuthorized: true,
            }),
        });
        await expect(reserveAlphaBotProposal({
            accessToken, accountId, sessionId, symbol: 'R_10', family: 'rise-fall',
            direction: 'rise', stake: 1, currency: 'USD', attestation: 'signed.payload',
            idempotencyKey: 'alpha:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        })).rejects.toThrow('atomic_reservation_response_failed_independent_validation');
        expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('sends demo-only purchase confirmation once and never retries', async () => {
        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: true,
            json: async () => ({ purchased: true, environment: 'demo', demoExecutionCompleted: true, status: 'open', contractId: '900000001', retryAllowed: false }),
        });
        await executeAlphaBotDemoTrade({ accessToken, accountId, tradeId: sessionId });
        expect(global.fetch).toHaveBeenCalledTimes(1);
        const [, request] = (global.fetch as jest.Mock).mock.calls[0];
        expect(JSON.parse(request.body)).toMatchObject({
            environment: 'demo',
            confirmDemoExecution: true,
            accountId,
            tradeId: sessionId,
        });
    });

    it('rejects a purchase response without verified demo contract identity', async () => {
        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: true,
            json: async () => ({
                purchased: true, environment: 'demo', demoExecutionCompleted: true,
                status: 'open', retryAllowed: false,
            }),
        });
        await expect(executeAlphaBotDemoTrade({
            accessToken, accountId, tradeId: sessionId,
        })).rejects.toThrow('demo_execution_response_unverified');
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('surfaces backend errors without retrying the request', async () => {
        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: false,
            json: async () => ({ error: 'purchase_outcome_unknown' }),
        });
        await expect(executeAlphaBotDemoTrade({
            accessToken, accountId, tradeId: sessionId,
        })).rejects.toThrow('purchase_outcome_unknown');
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });
});
