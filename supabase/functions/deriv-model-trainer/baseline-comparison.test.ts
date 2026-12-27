import { compareSequentialBaselines } from "./baseline-comparison";

describe("sequential challenger baselines", () => {
    it("returns finite metrics for binary and multiclass labels", () => {
        const cases: [number[], number[], number][] = [
            [[0, 1, 0, 1, 0, 1], [1, 0, 1], 2],
            [[0, 1, 2, 1, 0, 2, 1], [2, 1, 0], 3],
        ];
        for (const [training, test, classes] of cases) {
            const result = compareSequentialBaselines(training, test, classes, 4);
            for (const metric of [result.rollingFrequency, result.markovTransition]) {
                expect([metric.brier, metric.logLoss, metric.accuracy].every(Number.isFinite)).toBe(true);
                expect(metric.count).toBe(test.length);
            }
        }
    });

    it("uses only prior outcomes to produce each sequential forecast", () => {
        const baseline = compareSequentialBaselines([0, 0, 1, 1], [0, 0, 0], 2, 3);
        const changedFuture = compareSequentialBaselines([0, 0, 1, 1], [0, 1, 1], 2, 3);
        expect(baseline.rollingFrequency.count).toBe(changedFuture.rollingFrequency.count);
        expect(baseline.markovTransition.count).toBe(changedFuture.markovTransition.count);
    });

    it("rejects invalid labels, classes, and empty partitions", () => {
        expect(() => compareSequentialBaselines([], [0], 2)).toThrow();
        expect(() => compareSequentialBaselines([0], [], 2)).toThrow();
        expect(() => compareSequentialBaselines([0, 2], [1], 2)).toThrow();
        expect(() => compareSequentialBaselines([0], [1], 1)).toThrow();
    });
});
