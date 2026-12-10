import { analyzeMarketWindow, MarketTick, rankMarketSetups } from '../market-scanner.service';

describe('market scanner analysis', () => {
    const makeTicks = (values: number[]): MarketTick[] =>
        values.map((quote, index) => ({ quote, epoch: 1_700_000_000 + index }));

    it('waits for at least twenty valid samples', () => {
        expect(analyzeMarketWindow('R_10', 'Volatility 10 Index', makeTicks(Array(19).fill(100)))).toBeNull();
    });

    it('identifies a rising window and returns bounded heuristic scores', () => {
        const result = analyzeMarketWindow('R_10', 'Volatility 10 Index', makeTicks(Array.from({ length: 40 }, (_, index) => 100 + index * 0.2)));
        expect(result).not.toBeNull();
        expect(result?.trend).toBe('Bullish');
        expect(result?.changePct).toBeGreaterThan(0);
        expect(result?.score).toBeGreaterThanOrEqual(0);
        expect(result?.score).toBeLessThanOrEqual(100);
    });

    it('identifies a falling window', () => {
        const result = analyzeMarketWindow('R_25', 'Volatility 25 Index', makeTicks(Array.from({ length: 40 }, (_, index) => 200 - index * 0.25)));
        expect(result?.trend).toBe('Bearish');
        expect(result?.changePct).toBeLessThan(0);
    });

    it('ignores invalid samples and ranks higher scores first', () => {
        const valid = makeTicks(Array.from({ length: 25 }, (_, index) => 100 + index));
        const result = analyzeMarketWindow('R_50', 'Volatility 50 Index', [...valid, { quote: Number.NaN, epoch: 0 }]);
        expect(result?.samples).toBe(25);
        const low = { ...result!, symbol: 'LOW', score: 12 };
        const high = { ...result!, symbol: 'HIGH', score: 85 };
        expect(rankMarketSetups([low, high]).map(item => item.symbol)).toEqual(['HIGH', 'LOW']);
    });
});
