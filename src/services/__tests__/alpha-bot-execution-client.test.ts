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

    it('sends demo-only purchase confirmation once and never retries', async () => {
        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: true,
            json: async () => ({ purchased: true, environment: 'demo', demoExecutionCompleted: true }),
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
