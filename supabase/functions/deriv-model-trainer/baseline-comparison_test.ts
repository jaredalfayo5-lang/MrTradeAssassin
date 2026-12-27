import { compareSequentialBaselines } from "./baseline-comparison.ts";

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
