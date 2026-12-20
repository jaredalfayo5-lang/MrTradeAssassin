import { resetAccountTradeHistory, selectAccountTrades, selectOpenAccountTrades } from '../account-trade-scope.service';

type Trade = { id: string; accountLoginId?: string; status: 'OPEN' | 'WON' | 'LOST' | 'UNKNOWN' };
const records: Trade[] = [
    { id: 'a-open', accountLoginId: 'CR100', status: 'OPEN' },
    { id: 'a-win', accountLoginId: 'CR100', status: 'WON' },
    { id: 'b-open', accountLoginId: 'CR200', status: 'OPEN' },
    { id: 'b-loss', accountLoginId: 'CR200', status: 'LOST' },
    { id: 'legacy', status: 'WON' },
];

describe('account-scoped trade history', () => {
    it('selects only records for the exact authenticated account', () => {
        expect(selectAccountTrades(records, 'CR100').map(trade => trade.id)).toEqual(['a-open', 'a-win']);
        expect(selectAccountTrades(records, 'CR200').map(trade => trade.id)).toEqual(['b-open', 'b-loss']);
    });

    it('does not expose records when the account identity is absent', () => {
        expect(selectAccountTrades(records, '').map(trade => trade.id)).toEqual([]);
        expect(selectAccountTrades(records, '   ')).toEqual([]);
    });

    it('excludes legacy records with no account identity', () => {
        expect(selectAccountTrades(records, 'CR100').some(trade => trade.id === 'legacy')).toBe(false);
    });

    it('selects only open contracts for the requested account', () => {
        expect(selectOpenAccountTrades(records, 'CR100').map(trade => trade.id)).toEqual(['a-open']);
    });

    it('resets settled records for one account while preserving its open contracts and other accounts', () => {
        const result = resetAccountTradeHistory(records, 'CR100');
        expect(result.map(trade => trade.id)).toEqual(['a-open', 'b-open', 'b-loss', 'legacy']);
    });

    it('does not clear history if no account is authenticated', () => {
        expect(resetAccountTradeHistory(records, '').map(trade => trade.id)).toEqual(records.map(trade => trade.id));
    });

    it('respects a safe record limit', () => {
        expect(resetAccountTradeHistory(records, 'CR100', 2)).toHaveLength(2);
        expect(resetAccountTradeHistory(records, 'CR100', -1)).toEqual([]);
    });
});
