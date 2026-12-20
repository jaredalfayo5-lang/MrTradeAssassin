import { runDirectionalBaselineBacktest } from '../historical-backtest.service';

describe('offline directional baseline backtest', () => {
    it('evaluates only the next observed tick and reports bounded statistics', () => {
        const result = runDirectionalBaselineBacktest(Array.from({ length: 40 }, (_, index) => 100 + index), 8);
        expect(result.samples).toBe(40);
        expect(result.trades).toBeGreaterThan(0);
        expect(result.wins).toBe(result.trades);
        expect(result.losses).toBe(0);
        expect(result.winRate).toBe(100);
        expect(result.netPoints).toBe(result.wins);
    });

    it('ignores invalid quotes and clamps the lookback window', () => {
        const result = runDirectionalBaselineBacktest([100, 101, Number.NaN, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111], 1);
        expect(result.samples).toBe(12);
        expect(result.lookback).toBe(5);
    });

    it('returns a safe empty result when there are too few observations', () => {
        const result = runDirectionalBaselineBacktest([100, 101, 102], 10);
        expect(result.trades).toBe(0);
        expect(result.winRate).toBe(0);
        expect(result.maxDrawdownPoints).toBe(0);
    });

    it('calculates a clearly hypothetical payout scenario from user-supplied values', () => {
        const result = runDirectionalBaselineBacktest(Array.from({ length: 40 }, (_, index) => 100 + index), 8, { stake: 2, netPayoutPerWin: 1.5 });
        expect(result.scenario).toBeDefined();
        expect(result.scenario?.estimatedNet).toBe(result.wins * 1.5 - result.losses * 2);
        expect(result.scenario?.breakEvenWinRate).toBeCloseTo(57.142857, 5);
    });

    it('omits invalid hypothetical payout inputs', () => {
        const result = runDirectionalBaselineBacktest([100, 101, 102, 103, 104, 105, 106, 107], 5, { stake: 0, netPayoutPerWin: 2 });
        expect(result.scenario).toBeUndefined();
    });

    it('counts flat next-tick outcomes as ties, not wins or losses', () => {
        const result = runDirectionalBaselineBacktest([100, 101, 101, 102, 102, 103, 103, 104, 104, 105, 105, 106], 5);
        expect(result.ties).toBeGreaterThan(0);
        expect(result.trades).toBe(result.wins + result.losses);
    });
});
