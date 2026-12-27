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
