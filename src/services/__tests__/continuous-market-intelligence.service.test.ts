import { analyzeDigitOverOpportunity, analyzeTradeOpportunity, DigitTick, MarketCandle } from '../continuous-market-intelligence.service';

describe('continuous market intelligence', () => {
    const candles = (direction: 'up' | 'down'): MarketCandle[] => {
        let price = 100;
        return Array.from({ length: 900 }, (_, index) => {
            const previous = price;
            const drift = direction === 'up' ? 0.08 : -0.08;
            price += drift + Math.sin(index / 3) * 0.38;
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
        expect(result).not.toBeNull();
        expect(result?.direction).toBe('RISE');
        expect(result?.contractType).toBe('CALL');
        expect(result?.duration).toBe(5);
        expect(result?.confirmations).toContain('Deriv contract availability verified');
    });
    describe('DIGITOVER barrier 3 recommendations', () => {
        const contracts = [{ contract_type: 'DIGITOVER' }];
        const highOverSample: DigitTick[] = Array.from({ length: 1000 }, (_, index) => ({
            quote: 100 + ([4, 5, 6, 7, 8, 9][index % 6] / 100),
            pipSize: 2,
        }));

        it('requires an available Deriv DIGITOVER contract and a live proposal', () => {
            expect(analyzeDigitOverOpportunity('1HZ100V', 'Volatility 100 (1s)', highOverSample, [], { ask_price: 1, payout: 1.5 })).toBeNull();
            expect(analyzeDigitOverOpportunity('1HZ100V', 'Volatility 100 (1s)', highOverSample, contracts, null)).toBeNull();
        });

        it('rejects samples that are too small', () => {
            expect(analyzeDigitOverOpportunity('1HZ100V', 'Volatility 100 (1s)', highOverSample.slice(0, 100), contracts, { ask_price: 1, payout: 1.5 })).toBeNull();
        });

        it('recommends Over 3 only when conservative historical frequency clears proposal break-even', () => {
            const result = analyzeDigitOverOpportunity('1HZ100V', 'Volatility 100 (1s)', highOverSample, contracts, { ask_price: 1, payout: 1.5 }, Date.now(), 3);
            expect(result).not.toBeNull();
            expect(result?.strategy).toBe('DIGIT_OVER');
            expect(result?.contractType).toBe('DIGITOVER');
            expect(result?.barrier).toBe('3');
            expect(result?.duration).toBe(1);
            expect(result?.durationUnit).toBe('t');
            expect(result?.entryExplanation).toContain('95% lower confidence bound');
        });

        it('keeps a high break-even candidate visible as WATCH ONLY, not qualified', () => {
            const result = analyzeDigitOverOpportunity('1HZ100V', 'Volatility 100 (1s)', highOverSample, contracts, { ask_price: 1, payout: 1.01 }, Date.now(), 3);
            expect(result).not.toBeNull();
            expect(result?.qualified).toBe(false);
            expect(result?.entryExplanation).toContain('WATCH ONLY');
        });
    });

});
