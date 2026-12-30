import { compareSequentialBaselines, forecastSequentialBaselines } from "./baseline-comparison.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};
function close(actual: number, expected: number, message: string) {
  if (Math.abs(actual - expected) >= 1e-10) throw new Error(message + ": expected " + expected + ", got " + actual);
}

registerTest("binary sequential baseline Brier scores use the same scale as trainer evaluation", () => {
  const result = compareSequentialBaselines([0, 0, 0], [1], 2, 3);
  close(result.rollingFrequency.brier, 0.64, "rolling binary Brier score");
  close(result.markovTransition.brier, 0.5625, "Markov binary Brier score");
});


registerTest("resets rolling and Markov history across gaps in training and test samples", () => {
  const equal = (actual: unknown, expected: unknown, label: string) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
    }
  };
  const afterTrainingGap = forecastSequentialBaselines(
    [0, 0, 1, 1],
    [0, 0],
    2,
    4,
    [0, 1, 5, 6],
    [7, 8],
  );
  // Only the contiguous final training segment [1, 1] remains.
  equal(afterTrainingGap.rollingFrequency[0], [0.25, 0.75], "rolling history after training gap");

  const afterTestGap = forecastSequentialBaselines(
    [0, 0, 1, 1],
    [0, 0, 1],
    2,
    4,
    [0, 1, 5, 6],
    [9, 10, 11],
  );
  equal(afterTestGap.rollingFrequency[0], [0.5, 0.5], "rolling prior after test gap");
  equal(afterTestGap.markovTransition[0], [0.5, 0.5], "Markov prior after test gap");
  if (JSON.stringify(afterTestGap.markovTransition[2]) === JSON.stringify(afterTestGap.rollingFrequency[2])) {
    throw new Error("Markov must learn only from contiguous post-gap observations.");
  }
});
