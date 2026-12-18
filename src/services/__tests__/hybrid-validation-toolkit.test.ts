import {
    createPurgedWalkForwardFolds,
    DelayedOutcomeLedger,
    evaluatePayoutAdjustedOutcomes,
    extractTickFeatures,
    OnlineChangePointDetector,
} from '../hybrid-validation-toolkit';

describe('hybrid validation toolkit', () => {
    it('does not score a forecast before its target tick', () => {
        const ledger = new DelayedOutcomeLedger();
        expect(ledger.issue({
            id: 'f1', symbol: 'R_100', horizonTicks: 5,
            issuedAtTick: 100, targetTick: 105, probabilityUp: 0.7,
        })).toBe(true);
        expect(ledger.resolve('f1', 104, 1)).toBe(false);
        expect(ledger.report('R_100').resolved).toBe(0);
        expect(ledger.resolve('f1', 105, 1)).toBe(true);
        expect(ledger.report('R_100').resolved).toBe(1);
        expect(ledger.resolve('f1', 106, 0)).toBe(false);
    });

    it('rejects duplicate forecast identifiers and invalid horizons', () => {
        const ledger = new DelayedOutcomeLedger();
        const record = {
            id: 'f1', symbol: 'R_10', horizonTicks: 3,
            issuedAtTick: 10, targetTick: 13, probabilityUp: 0.5,
        };
        expect(ledger.issue(record)).toBe(true);
        expect(ledger.issue(record)).toBe(false);
        expect(ledger.issue({ ...record, id: 'bad', targetTick: 12 })).toBe(false);
    });

    it('computes calibration metrics only from resolved labels', () => {
        const ledger = new DelayedOutcomeLedger();
        ledger.issue({ id: 'a', symbol: 'R_50', horizonTicks: 1, issuedAtTick: 1, targetTick: 2, probabilityUp: 0.8 });
        ledger.issue({ id: 'b', symbol: 'R_50', horizonTicks: 1, issuedAtTick: 2, targetTick: 3, probabilityUp: 0.2 });
        ledger.resolve('a', 2, 1);
        ledger.resolve('b', 3, 0);
        const report = ledger.report('R_50');
        expect(report.resolved).toBe(2);
        expect(report.pending).toBe(0);
        expect(report.brierScore).toBeCloseTo(0.04);
        expect(report.expectedCalibrationError).toBeCloseTo(0.2);
    });

    it('creates non-overlapping purged expanding folds', () => {
        const folds = createPurgedWalkForwardFolds(100, 3, 5, 2);
        expect(folds.length).toBe(3);
        expect(folds[0].trainEnd).toBeLessThanOrEqual(folds[0].testStart - 5);
        expect(folds[1].trainEnd).toBeLessThanOrEqual(folds[1].testStart - 5);
    });

    it('extracts deterministic features only after sufficient history', () => {
        expect(extractTickFeatures([1, 2, 3], 5, 10)).toBeNull();
        const quotes = Array.from({ length: 121 }, (_, i) => 100 + i * 0.1 + Math.sin(i) * 0.01);
        const features = extractTickFeatures(quotes, 20, 100);
        expect(features).not.toBeNull();
        expect(features?.sampleSize).toBe(121);
        expect(Number.isFinite(features?.returnStdDev)).toBe(true);
    });

    it('detects a sustained distribution shift without authorizing a trade', () => {
        const detector = new OnlineChangePointDetector();
        for (let i = 0; i < 50; i += 1) detector.update(0);
        let state;
        for (let i = 0; i < 30; i += 1) state = detector.update(2);
        expect(state?.changeDetected).toBe(true);
    });

    it('uses realized net returns for payout-adjusted expectancy', () => {
        const result = evaluatePayoutAdjustedOutcomes([
            { won: true, netReturnPerUnitStake: 0.8 },
            { won: false, netReturnPerUnitStake: -1 },
            { won: true, netReturnPerUnitStake: 0.8 },
        ]);
        expect(result?.winRate).toBeCloseTo(2 / 3);
        expect(result?.expectedReturnPerUnitStake).toBeCloseTo(0.2);
        expect(result?.profitable).toBe(true);
    });
});
