import { assertEquals, assertThrows } from "jsr:@std/assert";
import { compareSequentialBaselines } from "./baseline-comparison.ts";

Deno.test("binary and multiclass baselines return finite metrics", () => {
  const cases: [number[], number[], number][] = [
    [[0, 1, 0, 1, 0, 1], [1, 0, 1], 2],
    [[0, 1, 2, 1, 0, 2, 1], [2, 1, 0], 3],
  ];
  for (const [training, test, classes] of cases) {
    const result = compareSequentialBaselines(training, test, classes, 4);
    for (const metric of [result.rollingFrequency, result.markovTransition]) {
      if (![metric.brier, metric.logLoss, metric.accuracy].every(Number.isFinite)) throw new Error("metrics must be finite");
      assertEquals(metric.count, test.length);
    }
  }
});

Deno.test("rejects invalid labels, classes, and empty partitions", () => {
  assertThrows(() => compareSequentialBaselines([], [0], 2));
  assertThrows(() => compareSequentialBaselines([0], [], 2));
  assertThrows(() => compareSequentialBaselines([0, 2], [1], 2));
  assertThrows(() => compareSequentialBaselines([0], [1], 1));
});
