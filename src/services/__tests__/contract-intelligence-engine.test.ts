import { analyzeContractFamily } from '../contract-intelligence-engine';

const quotes = Array.from({ length: 5100 }, (_, index) => 100 + index * 0.013 + Math.sin(index / 3) * 0.04);
const now = Date.now();

describe('independent contract intelligence', () => {
    it('keeps each contract family on its own analysis path', () => {
        const rise = analyzeContractFamily('R_100', 'rise-fall', quotes, 3, now, now);
        const even = analyzeContractFamily('R_100', 'even-odd', quotes, 3, now, now);
        const over = analyzeContractFamily('R_100', 'over-under', quotes, 3, now, now);
        const matches = analyzeContractFamily('R_100', 'matches-differs', quotes, 3, now, now);
        expect(rise.metrics.rsi14).not.toBeNull();
        expect(rise.metrics.ema9).not.toBeNull();
        expect(even.metrics.evenFrequency).toBeDefined();
        expect(over.metrics.overBarrierFrequency).toBeDefined();
        expect(matches.observations.lastDigit).toBeDefined();
        expect(even.metrics.macd).toBeUndefined();
        expect(rise.metrics.digitEntropyBits).toBeUndefined();
    });

    it('does not assess a market with insufficient tick history', () => {
        const result = analyzeContractFamily('R_10', 'even-odd', quotes.slice(0, 30), 3, now, now);
        expect(result.status).toBe('WARMING_UP');
        expect(result.metrics.digitEntropyBits).toBeUndefined();
        expect(result.signalAuthority).toBe(false);
    });

    it('marks stale market data instead of displaying it as ready', () => {
        const result = analyzeContractFamily('R_10', 'rise-fall', quotes, 3, now - 20_000, now);
        expect(result.status).toBe('STALE');
        expect(result.findings[0]).toContain('stale');
    });

    it('applies a selected over/under barrier and excludes exact matches', () => {
        const barrierSample = Array.from({ length: 5000 }, (_, index) => 100 + (index % 10) / 10);
        const result = analyzeContractFamily('R_100', 'over-under', barrierSample, 1, now, now, 4);
        expect(result.status).toBe('READY');
        expect(result.observations.barrier).toBe(4);
        expect(result.metrics.overBarrierFrequency).toBe(0.5);
        expect(result.metrics.underBarrierFrequency).toBe(0.4);
    });

    it('computes family-specific conditional transition statistics', () => {
        const repeated = Array.from({ length: 5000 }, () => 123.4);
        const matches = analyzeContractFamily('R_100', 'matches-differs', repeated, 1, now, now);
        expect(matches.metrics.conditionalMatchFrequency).toBe(1);
        expect(matches.metrics.conditionalDifferFrequency).toBe(0);

        const alternating = Array.from({ length: 5000 }, (_, index) => 100 + (index % 10) / 10);
        const parity = analyzeContractFamily('R_100', 'even-odd', alternating, 1, now, now);
        expect(parity.metrics.conditionalEvenFrequency).toBe(1);
        expect(parity.metrics.conditionalOddFrequency).toBe(0);
        const barrier = analyzeContractFamily('R_100', 'over-under', alternating, 1, now, now, 4);
        // Over states are followed by four Over outcomes and one Under outcome
        // (9 -> 0); equal-to-barrier digits break adjacent pairs.
        expect(barrier.metrics.conditionalOverFrequency).toBeCloseTo(0.8, 3);
        expect(barrier.metrics.conditionalUnderFrequency).toBeCloseTo(0.2, 3);
    });
    it('does not bridge equal-to-barrier ticks when counting conditional transitions', () => {
        const interrupted = Array.from({ length: 5000 }, (_, index) => 100 + [5, 4, 6][index % 3] / 10);
        const result = analyzeContractFamily('R_100', 'over-under', interrupted, 1, now, now, 4);
        expect(result.status).toBe('READY');
        expect(result.metrics.conditionalOverFrequency).toBeNull();
        expect(result.observations.conditionalTransitionCount).toBe(0);
    });

    it('never grants signal authority to descriptive statistics', () => {
        for (const family of ['rise-fall', 'over-under', 'even-odd', 'matches-differs'] as const) {
            const result = analyzeContractFamily('1HZ100V', family, quotes, 3, now, now);
            expect(result.signalAuthority).toBe(false);
        }
    });
});
