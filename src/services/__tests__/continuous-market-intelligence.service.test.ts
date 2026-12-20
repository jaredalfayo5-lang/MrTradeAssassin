import { isMarketDataFresh, isValidMarketCandle, MarketCandle } from '../continuous-market-intelligence.service';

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

describe('market feed freshness', () => {
    it('accepts a recent tick within the configured age', () => expect(isMarketDataFresh(90_000, 100_000, 15_000)).toBe(true));
    it('expires a tick older than the freshness window', () => expect(isMarketDataFresh(84_999, 100_000, 15_000)).toBe(false));
    it('rejects missing, invalid and future timestamps', () => {
        expect(isMarketDataFresh(0, 100_000)).toBe(false);
        expect(isMarketDataFresh(Number.NaN, 100_000)).toBe(false);
        expect(isMarketDataFresh(101_000, 100_000)).toBe(false);
    });
});
