import { resetAccountTradeHistory, selectAccountTrades, selectOpenAccountTrades } from '../account-trade-scope.service';

const records = [
    { id: 'a-won', accountLoginId: 'V100', status: 'WON' },
    { id: 'a-open', accountLoginId: 'V100', status: 'OPEN' },
    { id: 'b-lost', accountLoginId: 'V200', status: 'LOST' },
    { id: 'legacy', status: 'WON' },
];

describe('Deriv account trade isolation', () => {
    it('returns no account history until a login is authenticated', () => {
        expect(selectAccountTrades(records, '')).toEqual([]);
    });

    it('selects only the requested account and its open contracts', () => {
        expect(selectAccountTrades(records, 'V100').map(trade => trade.id)).toEqual(['a-won', 'a-open']);
        expect(selectOpenAccountTrades(records, 'V100').map(trade => trade.id)).toEqual(['a-open']);
    });

    it('resets one account while preserving its open contracts and all other records', () => {
        expect(resetAccountTradeHistory(records, 'V100').map(trade => trade.id)).toEqual(['b-lost', 'legacy', 'a-open']);
    });

    it('does not clear another account when there is no authenticated login', () => {
        expect(resetAccountTradeHistory(records, '')).toEqual(records);
    });
});
