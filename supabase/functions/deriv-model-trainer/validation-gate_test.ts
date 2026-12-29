import { evaluateWalkForwardGate, fitBrierTemperature } from "./validation-gate.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};
function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}
const passingFolds = () => [
  { brier: 0.20, strongestBaselineBrier: 0.22, logLoss: 0.60, strongestBaselineLogLoss: 0.65, accuracy: 0.62, strongestBaselineAccuracy: 0.60 },
  { brier: 0.21, strongestBaselineBrier: 0.22, logLoss: 0.61, strongestBaselineLogLoss: 0.64, accuracy: 0.62, strongestBaselineAccuracy: 0.60 },
  { brier: 0.22, strongestBaselineBrier: 0.22, logLoss: 0.66, strongestBaselineLogLoss: 0.65, accuracy: 0.62, strongestBaselineAccuracy: 0.60 },
];

registerTest("walk-forward gate requires three folds", () => {
  const result = evaluateWalkForwardGate(passingFolds().slice(0, 2));
  assert(!result.passed && result.reason === "insufficient_walk_forward_folds", "two folds must never approve");
});

registerTest("walk-forward gate requires at least two folds with 2 percent Brier improvement", () => {
  const folds = passingFolds();
  folds[1].brier = folds[1].strongestBaselineBrier * 0.98;
  const result = evaluateWalkForwardGate(folds);
  assert(!result.passed && result.brierImprovedFolds === 1, "exactly 2 percent is not a strict improvement beyond the required margin");
});

registerTest("walk-forward gate requires log-loss improvement in at least two folds", () => {
  const folds = passingFolds();
  folds[1].logLoss = folds[1].strongestBaselineLogLoss;
  const result = evaluateWalkForwardGate(folds);
  assert(!result.passed && result.logLossImprovedFolds === 1, "equal log loss is not an improvement");
});

registerTest("walk-forward gate requires one percentage point mean accuracy improvement", () => {
  const folds = passingFolds();
  folds.forEach(fold => { fold.accuracy = fold.strongestBaselineAccuracy + 0.009; });
  const result = evaluateWalkForwardGate(folds);
  assert(!result.passed && !result.accuracyImproved, "less than one percentage point must fail");
});

registerTest("walk-forward gate approves only when every strict criterion passes", () => {
  const result = evaluateWalkForwardGate(passingFolds());
  assert(result.passed, "all three independent criteria are met");
  assert(result.brierImprovedFolds === 2, "two Brier folds pass");
  assert(result.logLossImprovedFolds === 2, "two log-loss folds pass");
  assert(result.accuracyImproved, "mean accuracy clears one percentage point");
});

registerTest("walk-forward gate rejects invalid metrics", () => {
  const folds = passingFolds();
  folds[0].brier = Number.NaN;
  let rejected = false;
  try { evaluateWalkForwardGate(folds); } catch { rejected = true; }
  assert(rejected, "NaN metrics must never enter approval");
});


registerTest("Brier calibration sharpens consistently correct binary probabilities", () => {
  const temperature = fitBrierTemperature([
    { logits: [0, 2], y: 1 },
    { logits: [0, 1.5], y: 1 },
    { logits: [0, 3], y: 1 },
  ]);
  assert(temperature === 0.5, "correct confident predictions should choose the lowest tested temperature");
});

registerTest("Brier calibration softens consistently incorrect binary probabilities", () => {
  const temperature = fitBrierTemperature([
    { logits: [0, 2], y: 0 },
    { logits: [0, 1.5], y: 0 },
    { logits: [0, 3], y: 0 },
  ]);
  assert(temperature === 3, "incorrect confident predictions should choose the highest tested temperature");
});

registerTest("Brier calibration supports ten-class probability vectors", () => {
  const temperature = fitBrierTemperature([
    { logits: [3, 0, 0, 0, 0, 0, 0, 0, 0, 0], y: 0 },
    { logits: [0, 0, 0, 0, 0, 0, 0, 0, 0, 3], y: 9 },
  ]);
  assert(temperature === 0.5, "multiclass correct predictions should be sharpened");
});

registerTest("Brier calibration rejects empty or malformed partitions", () => {
  let emptyRejected = false;
  try { fitBrierTemperature([]); } catch { emptyRejected = true; }
  assert(emptyRejected, "empty calibration partitions must fail closed");
  let malformedRejected = false;
  try { fitBrierTemperature([{ logits: [0, Number.NaN], y: 1 }]); } catch { malformedRejected = true; }
  assert(malformedRejected, "non-finite logits must fail closed");
});
