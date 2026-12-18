import { isValidMarketCandle, MarketCandle } from '../continuous-market-intelligence.service';

describe('market data validation', () => {
    const valid: MarketCandle = { epoch: 1_700_000_000, open: 100, high: 102, low: 99, close: 101 };
    it('accepts valid OHLC data', () => expect(isValidMarketCandle(valid)).toBe(true));
    it('rejects impossible high and low values', () => {
        expect(isValidMarketCandle({ ...valid, high: 100.5 })).toBe(false);
        expect(isValidMarketCandle({ ...valid, low: 100.5 })).toBe(false);
    });
    it('rejects non-finite or non-positive values', () => {
        expect(isValidMarketCandle({ ...valid, close: Number.NaN })).toBe(false);
        expect(isValidMarketCandle({ ...valid, open: 0 })).toBe(false);
    });
});
