jest.mock('@/services/oauth-token-exchange.service', () => ({
    OAuthTokenExchangeService: { getAccessToken: jest.fn(() => 'test-deriv-token') },
}));

import { getLatestAIReview, requestAIReview } from '../ai-intelligence-service';

const makeResponse = (assessment: string) => ({
    ok: true,
    json: async () => ({ assessment, notes: [assessment + ' audit note'] }),
});

describe('AI intelligence account isolation', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
        global.fetch = originalFetch;
        jest.restoreAllMocks();
    });

    it('keeps review cache entries isolated between Deriv accounts', async () => {
        const fetchMock = jest.fn()
            .mockResolvedValueOnce(makeResponse('INSPECT'))
            .mockResolvedValueOnce(makeResponse('NO_ANOMALY'));
        global.fetch = fetchMock as any;
        const symbol = 'TEST_ACCOUNT_SCOPE_' + Date.now();
        const base = {
            symbol,
            family: 'rise-fall',
            modelVersion: 'test-one-tick-v1',
            validationAccuracy: 0.61,
            validationBrier: 0.19,
            probabilities: [0.61, 0.39],
            regime: 'NORMAL',
            technicalDirection: 'BULLISH',
            reasons: ['test diagnostic'],
        };

        requestAIReview({ ...base, accountId: 'CR-DEMO-ACCOUNT-A' });
        requestAIReview({ ...base, accountId: 'CR-DEMO-ACCOUNT-B' });
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(getLatestAIReview(symbol, 'rise-fall', 'CR-DEMO-ACCOUNT-A')?.assessment).toBe('INSPECT');
        expect(getLatestAIReview(symbol, 'rise-fall', 'CR-DEMO-ACCOUNT-B')?.assessment).toBe('NO_ANOMALY');
        expect(getLatestAIReview(symbol, 'rise-fall', 'CR-OTHER-ACCOUNT')).toBeNull();
    });
});
