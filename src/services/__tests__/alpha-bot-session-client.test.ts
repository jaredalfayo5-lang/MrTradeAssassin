import { getAlphaBotSessionStatus, startAlphaBotServerSession } from '../alpha-bot-session-client';

describe('Alpha Bot session client', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
        global.fetch = originalFetch;
        jest.restoreAllMocks();
    });

    it('creates a demo-only session with validated risk limits and refuses execution authority', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                started: true,
                executionEnabled: false,
                environment: 'demo',
                sessionId: 'a2c9b4f2-0b1c-4a87-8b2f-cc4c27b2a6c1',
                currency: 'USD',
            }),
        });
        const result = await startAlphaBotServerSession(
            'deriv-demo-access-token-with-valid-length',
            'VRTC123456',
            { stopLoss: 10, targetProfit: 15, maxStake: 2, maxCombinedExposure: 10 },
            'USD',
        );
        expect(result).toEqual({
            sessionId: 'a2c9b4f2-0b1c-4a87-8b2f-cc4c27b2a6c1',
            currency: 'USD',
            executionEnabled: false,
        });
        const [, request] = (global.fetch as jest.Mock).mock.calls[0];
        expect(JSON.parse(request.body)).toEqual({
            action: 'start', accountId: 'VRTC123456', stopLoss: 10, targetProfit: 15,
            maxStake: 2, maxCombinedExposure: 10, currency: 'USD',
        });
    });

    it('rejects invalid risk limits before contacting the server', async () => {
        global.fetch = jest.fn();
        await expect(startAlphaBotServerSession(
            'deriv-demo-access-token-with-valid-length',
            'VRTC123456',
            { stopLoss: 10, targetProfit: 15, maxStake: 12, maxCombinedExposure: 10 },
            'USD',
        )).rejects.toThrow('Invalid Alpha Bot risk limits.');
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('returns session and outstanding ledger trades in one request', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                session: {
                    id: 'a2c9b4f2-0b1c-4a87-8b2f-cc4c27b2a6c1', state: 'stopping', environment: 'demo',
                    currency: 'USD', stop_loss: 10, target_profit: 10, max_stake: 2, max_combined_exposure: 10,
                    realized_pnl: 0, open_exposure: 2, revision: 1, stop_reason: null, started_at: null,
                    stopped_at: null, heartbeat_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
                },
                outstandingTrades: [{ tradeId: 'trade-1', status: 'purchase_unknown' }, { tradeId: 'trade-2', status: 'open' }],
            }),
        });
        const session = await getAlphaBotSessionStatus('deriv-demo-access-token-with-valid-length', 'VRTC123456');
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(session?.outstandingTrades).toEqual([
            { tradeId: 'trade-1', status: 'purchase_unknown' },
            { tradeId: 'trade-2', status: 'open' },
        ]);
        const [, request] = (global.fetch as jest.Mock).mock.calls[0];
        expect(JSON.parse(request.body)).toEqual({ action: 'status', accountId: 'VRTC123456' });
    });
});
