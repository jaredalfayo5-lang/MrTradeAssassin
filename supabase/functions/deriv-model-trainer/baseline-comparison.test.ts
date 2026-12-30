import { compareSequentialBaselines, forecastSequentialBaselines } from "./baseline-comparison";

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

    it("does not let future test outcomes change earlier forecasts", () => {
        const first = forecastSequentialBaselines([0, 0, 1, 1], [0, 1, 0], 2, 3);
        const changedFuture = forecastSequentialBaselines([0, 0, 1, 1], [0, 1, 1], 2, 3);

        expect(first.rollingFrequency[0]).toEqual(changedFuture.rollingFrequency[0]);
        expect(first.rollingFrequency[1]).toEqual(changedFuture.rollingFrequency[1]);
        expect(first.markovTransition[0]).toEqual(changedFuture.markovTransition[0]);
        expect(first.markovTransition[1]).toEqual(changedFuture.markovTransition[1]);
    });

    it("updates rolling history only after emitting each forecast", () => {
        const result = forecastSequentialBaselines([0, 0, 0, 0], [1, 1], 2, 2);
        // The initial two-item window is [0, 0], so the first forecast is
        // Laplace-smoothed [3/4, 1/4], before the first test label is observed.
        expect(result.rollingFrequency[0][0]).toBeCloseTo(0.75, 12);
        expect(result.rollingFrequency[0][1]).toBeCloseTo(0.25, 12);
        // After observing 1, the rolling window becomes [0, 1].
        expect(result.rollingFrequency[1][0]).toBeCloseTo(0.5, 12);
        expect(result.rollingFrequency[1][1]).toBeCloseTo(0.5, 12);
    });

    it("resets rolling and Markov history across gaps in training and test samples", () => {
        const afterTrainingGap = forecastSequentialBaselines(
            [0, 0, 1, 1],
            [0, 0],
            2,
            4,
            [0, 1, 5, 6],
            [7, 8],
        );
        // Only the contiguous final training segment [1, 1] remains.
        expect(afterTrainingGap.rollingFrequency[0][0]).toBeCloseTo(0.25, 12);
        expect(afterTrainingGap.rollingFrequency[0][1]).toBeCloseTo(0.75, 12);

        const afterTestGap = forecastSequentialBaselines(
            [0, 0, 1, 1],
            [0, 0, 1],
            2,
            4,
            [0, 1, 5, 6],
            [9, 10, 11],
        );
        // The gap before the first test sample clears both old frequency
        // counts and old transitions, producing an uninformative prior.
        expect(afterTestGap.rollingFrequency[0]).toEqual([0.5, 0.5]);
        expect(afterTestGap.markovTransition[0]).toEqual([0.5, 0.5]);
        // A new transition can be learned only from post-gap observations.
        expect(afterTestGap.markovTransition[2]).not.toEqual(afterTestGap.rollingFrequency[2]);
    });

    it("rejects mismatched or non-monotonic sample indices", () => {
        expect(() => forecastSequentialBaselines([0, 1], [1], 2, 4, [1], [2])).toThrow();
        expect(() => forecastSequentialBaselines([0, 1], [1], 2, 4, [2, 1], [3])).toThrow();
        expect(() => forecastSequentialBaselines([0, 1], [1], 2, 4, [1, 2])).toThrow();
    });

    it("rejects invalid labels, classes, and empty partitions", () => {
        expect(() => compareSequentialBaselines([], [0], 2)).toThrow();
        expect(() => compareSequentialBaselines([0], [], 2)).toThrow();
        expect(() => compareSequentialBaselines([0, 2], [1], 2)).toThrow();
        expect(() => compareSequentialBaselines([0], [1], 1)).toThrow();
    });
});
