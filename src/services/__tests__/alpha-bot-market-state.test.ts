import {
    EMPTY_ALPHA_BOT_MARKET_SNAPSHOT,
    getAlphaBotMarketSnapshot,
    publishAlphaBotMarketSnapshot,
    subscribeAlphaBotMarketSnapshot,
} from '../alpha-bot-market-state';

describe('Alpha Bot shared scanner state', () => {
    beforeEach(() => publishAlphaBotMarketSnapshot(EMPTY_ALPHA_BOT_MARKET_SNAPSHOT));

    it('publishes live scanner snapshots to subscribers', () => {
        const listener = jest.fn();
        const unsubscribe = subscribeAlphaBotMarketSnapshot(listener);
        const snapshot = {
            ...EMPTY_ALPHA_BOT_MARKET_SNAPSHOT,
            isScanning: true,
            diagnostics: {
                ...EMPTY_ALPHA_BOT_MARKET_SNAPSHOT.diagnostics,
                discoveredMarkets: 12,
                subscribedMarkets: 10,
                liveTicks: 250,
            },
            updatedAt: 12345,
        };

        publishAlphaBotMarketSnapshot(snapshot);

        expect(listener).toHaveBeenLastCalledWith(snapshot);
        expect(getAlphaBotMarketSnapshot()).toBe(snapshot);
        unsubscribe();
    });

    it('stops delivering updates after unsubscribe', () => {
        const listener = jest.fn();
        const unsubscribe = subscribeAlphaBotMarketSnapshot(listener);
        const callsBeforeUnsubscribe = listener.mock.calls.length;

        unsubscribe();
        publishAlphaBotMarketSnapshot({
            ...EMPTY_ALPHA_BOT_MARKET_SNAPSHOT,
            isScanning: true,
        });

        expect(listener).toHaveBeenCalledTimes(callsBeforeUnsubscribe);
    });
});
