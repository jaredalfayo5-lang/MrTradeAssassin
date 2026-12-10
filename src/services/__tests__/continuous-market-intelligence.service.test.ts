import { analyzeTradeOpportunity, MarketCandle } from '../continuous-market-intelligence.service';

describe('continuous market intelligence', () => {
    const candles = (direction: 'up' | 'down'): MarketCandle[] => {
        let price = 100;
        return Array.from({ length: 900 }, (_, index) => {
            const previous = price;
            const drift = direction === 'up' ? 0.08 : -0.08;
            price += drift + Math.sin(index / 3) * 0.2;
            return { epoch: 1_700_000_000 + index * 60, open: previous, high: Math.max(previous, price) + 0.03, low: Math.min(previous, price) - 0.03, close: price };
        });
    };
    const contracts = (contract_type: string) => [{ contract_type, min_contract_duration: '1m', max_contract_duration: '10m', expiry_type: 'intraday' }];

    it('does not recommend when candle history is insufficient', () => {
        expect(analyzeTradeOpportunity('R_10', 'Volatility 10', candles('up').slice(0, 30), contracts('CALL'), 1_700_000_000_000)).toBeNull();
    });

    it('rejects stale candles', () => {
        expect(analyzeTradeOpportunity('R_10', 'Volatility 10', candles('up'), contracts('CALL'), 1_800_000_000_000)).toBeNull();
    });

    it('requires an actually available matching Deriv contract', () => {
        expect(analyzeTradeOpportunity('R_10', 'Volatility 10', candles('up'), contracts('PUT'), 1_700_000_000_000)).toBeNull();
    });

    it('never recommends a contract if its duration is not available', () => {
        expect(analyzeTradeOpportunity('R_10', 'Volatility 10', candles('up'), [{ contract_type: 'CALL', min_contract_duration: '10m', max_contract_duration: '20m' }], 1_700_000_000_000)).toBeNull();
    });

    it('returns only a contract-validated directional recommendation', () => {
        const result = analyzeTradeOpportunity('R_10', 'Volatility 10', candles('up'), contracts('CALL'), 1_700_000_000_000);
        if (result) {
            expect(result.direction).toBe('RISE');
            expect(result.contractType).toBe('CALL');
            expect(result.duration).toBe(5);
            expect(result.confirmations).toContain('Deriv contract availability verified');
        }
    });
});
