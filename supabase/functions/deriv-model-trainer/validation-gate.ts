export type WalkForwardGateFold = {
  brier: number;
  strongestBaselineBrier: number;
  logLoss: number;
  strongestBaselineLogLoss: number;
  accuracy: number;
  strongestBaselineAccuracy: number;
};

export type WalkForwardGateResult = {
  passed: boolean;
  brierImprovedFolds: number;
  logLossImprovedFolds: number;
  accuracyImproved: boolean;
  meanAccuracy: number;
  meanStrongestBaselineAccuracy: number;
  reason: string;
};

/**
 * Keep model approval strict and explicit. The candidate must beat the
 * strongest available baseline by >=2% Brier in at least two folds, beat
 * baseline log loss in at least two folds, and exceed mean baseline accuracy
 * by at least one percentage point. Exactly three chronological folds are
 * required by the trainer.
 */
export function evaluateWalkForwardGate(
  folds: WalkForwardGateFold[],
  requiredFolds = 3,
): WalkForwardGateResult {
  if (!Number.isInteger(requiredFolds) || requiredFolds < 1) {
    throw new Error("requiredFolds must be a positive integer");
  }
  if (!Array.isArray(folds) || folds.length !== requiredFolds) {
    return {
      passed: false,
      brierImprovedFolds: 0,
      logLossImprovedFolds: 0,
      accuracyImproved: false,
      meanAccuracy: 0,
      meanStrongestBaselineAccuracy: 0,
      reason: "insufficient_walk_forward_folds",
    };
  }
  for (const fold of folds) {
    const values = [fold.brier, fold.strongestBaselineBrier, fold.logLoss,
      fold.strongestBaselineLogLoss, fold.accuracy, fold.strongestBaselineAccuracy];
    if (values.some(value => !Number.isFinite(value) || value < 0) ||
        fold.brier > 1 || fold.strongestBaselineBrier > 1 ||
        fold.accuracy > 1 || fold.strongestBaselineAccuracy > 1) {
      throw new Error("walk-forward fold metrics must be finite probabilities and non-negative losses");
    }
  }
  const brierImprovedFolds = folds.filter(fold =>
    fold.brier < fold.strongestBaselineBrier * 0.98
  ).length;
  const logLossImprovedFolds = folds.filter(fold =>
    fold.logLoss < fold.strongestBaselineLogLoss
  ).length;
  const meanAccuracy = folds.reduce((sum, fold) => sum + fold.accuracy, 0) / folds.length;
  const meanStrongestBaselineAccuracy = folds.reduce(
    (sum, fold) => sum + fold.strongestBaselineAccuracy, 0,
  ) / folds.length;
  const accuracyImproved = meanAccuracy >= meanStrongestBaselineAccuracy + 0.01;
  const passed = brierImprovedFolds >= 2 && logLossImprovedFolds >= 2 && accuracyImproved;
  return {
    passed,
    brierImprovedFolds,
    logLossImprovedFolds,
    accuracyImproved,
    meanAccuracy,
    meanStrongestBaselineAccuracy,
    reason: passed ? "passed" : "did_not_beat_baseline_consistently",
  };
}


/**
 * Select a probability temperature on a dedicated calibration partition by
 * multiclass-capable Brier score. Binary logits are represented as [0, z].
 * The caller must keep the chronological evaluation fold untouched.
 */
export function fitBrierTemperature(
  samples: { logits: number[]; y: number }[],
): number {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error("calibration_partition_empty");
  }
  const classCount = samples[0]?.logits?.length ?? 0;
  if (classCount < 2) throw new Error("calibration_logits_invalid");
  for (const sample of samples) {
    if (!Array.isArray(sample.logits) || sample.logits.length !== classCount ||
        !Number.isInteger(sample.y) || sample.y < 0 || sample.y >= classCount ||
        sample.logits.some(value => !Number.isFinite(value))) {
      throw new Error("calibration_sample_invalid");
    }
  }
  const candidates = Array.from({ length: 51 }, (_, index) => 0.5 + index * 0.05);
  let bestTemperature = 1;
  let bestBrier = Infinity;
  for (const temperature of candidates) {
    let totalBrier = 0;
    for (const sample of samples) {
      const scaled = sample.logits.map(value => value / temperature);
      const maximum = Math.max(...scaled);
      const exponentials = scaled.map(value => Math.exp(Math.max(-30, value - maximum)));
      const total = exponentials.reduce((sum, value) => sum + value, 0);
      for (let category = 0; category < classCount; category++) {
        const probability = exponentials[category] / total;
        const target = sample.y === category ? 1 : 0;
        totalBrier += (probability - target) ** 2 / classCount;
      }
    }
    const meanBrier = totalBrier / samples.length;
    if (Number.isFinite(meanBrier) && meanBrier < bestBrier) {
      bestBrier = meanBrier;
      bestTemperature = temperature;
    }
  }
  if (!Number.isFinite(bestBrier)) throw new Error("calibration_score_invalid");
  return bestTemperature;
}
