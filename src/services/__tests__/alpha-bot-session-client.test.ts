import { getAlphaBotSessionStatus } from '../alpha-bot-session-client';

describe('Alpha Bot session recovery snapshot', () => {
    const originalFetch = global.fetch;

    beforeEach(() => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                session: {
                    id: 'a2c9b4f2-0b1c-4a87-8b2f-cc4c27b2a6c1',
                    state: 'stopping',
                    environment: 'demo',
                    currency: 'USD',
                    stop_loss: 10,
                    target_profit: 10,
                    max_stake: 2,
                    max_combined_exposure: 10,
                    realized_pnl: 0,
                    open_exposure: 2,
                    revision: 1,
                    stop_reason: null,
                    started_at: null,
                    stopped_at: null,
                    heartbeat_at: null,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                },
                outstandingTrades: [
                    { tradeId: 'trade-1', status: 'purchase_unknown' },
                    { tradeId: 'trade-2', status: 'open' },
                ],
                reconciliationRequired: true,
                executionEnabled: false,
            }),
        });
    });

    afterEach(() => {
        global.fetch = originalFetch;
        jest.restoreAllMocks();
    });

    it('returns session and outstanding ledger trades in one rate-limit-safe request', async () => {
        const session = await getAlphaBotSessionStatus(
            'deriv-demo-access-token-with-valid-length',
            'VRTC123456',
        );

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(session?.outstandingTrades).toEqual([
            { tradeId: 'trade-1', status: 'purchase_unknown' },
            { tradeId: 'trade-2', status: 'open' },
        ]);
        const [, request] = (global.fetch as jest.Mock).mock.calls[0];
        expect(JSON.parse(request.body)).toEqual({
            action: 'status',
            accountId: 'VRTC123456',
        });
    });
});
