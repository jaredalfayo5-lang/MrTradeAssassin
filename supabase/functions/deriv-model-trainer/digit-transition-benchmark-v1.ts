import { buildCompactV1Features } from "../shared/compact-v1-features.ts";
import { buildDigitTransitionV1Features } from "./digit-transition-v1.ts";

export type PairedSample = { index: number; y: number; compact: number[]; challenger: number[] };
export type Metrics = { accuracy: number; brier: number; logLoss: number; count: number };
export type Benchmark = {
  status: "evaluated" | "insufficient_samples";
  folds: Array<{ trainCount: number; testCount: number; compact: Metrics; challenger: Metrics; brierImproved: boolean; logLossImproved: boolean; accuracyDelta: number }>;
  compactMean: Metrics | null;
  challengerMean: Metrics | null;
  brierImprovedFolds: number;
  logLossImprovedFolds: number;
  accuracyImproved: boolean;
  passed: boolean;
  reason: string;
};

const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
const softmax = (values: number[]) => {
  const max = Math.max(...values);
  const exp = values.map(v => Math.exp(Math.max(-30, Math.min(0, v - max))));
  const sum = exp.reduce((a, b) => a + b, 0) || 1;
  return exp.map(v => v / sum);
};
type Row = { x: number[]; y: number; index: number };
type Scaler = { mean: number[]; scale: number[] };

function fitScaler(rows: Row[]): Scaler {
  const n = rows[0].x.length, mean = Array(n).fill(0), variance = Array(n).fill(0);
  for (const row of rows) for (let j = 0; j < n; j++) mean[j] += row.x[j] / rows.length;
  for (const row of rows) for (let j = 0; j < n; j++) variance[j] += (row.x[j] - mean[j]) ** 2 / rows.length;
  return { mean, scale: variance.map(v => Math.max(1e-6, Math.sqrt(v))) };
}
function applyScaler(rows: Row[], scaler: Scaler): Row[] {
  return rows.map(row => ({ ...row, x: row.x.map((v, j) => Math.max(-5, Math.min(5, (v - scaler.mean[j]) / scaler.scale[j]))) }));
}
function fit(rows: Row[], classes: number): number[][] {
  const dimension = rows[0].x.length;
  const weights = Array.from({ length: classes }, () => Array(dimension + 1).fill(0));
  const epochs = 12, rate = classes === 2 ? 0.035 : 0.025, l2 = 0.01;
  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradient = weights.map(w => Array(w.length).fill(0));
    for (const row of rows) {
      const logits = weights.map(w => w[0] + row.x.reduce((sum, v, j) => sum + v * w[j + 1], 0));
      const probabilities = classes === 2 ? [1 - sigmoid(logits[1]), sigmoid(logits[1])] : softmax(logits);
      for (let c = 0; c < classes; c++) {
        const error = probabilities[c] - (row.y === c ? 1 : 0);
        gradient[c][0] += error;
        for (let j = 0; j < dimension; j++) gradient[c][j + 1] += error * row.x[j];
      }
    }
    for (let c = 0; c < classes; c++) for (let j = 0; j < weights[c].length; j++) {
      weights[c][j] -= rate / rows.length * (gradient[c][j] + (j ? l2 * weights[c][j] * rows.length : 0));
    }
  }
  return weights;
}
function evaluate(rows: Row[], weights: number[][], classes: number): Metrics {
  let correct = 0, brier = 0, logLoss = 0;
  for (const row of rows) {
    const logits = weights.map(w => w[0] + row.x.reduce((sum, v, j) => sum + v * w[j + 1], 0));
    const p = classes === 2 ? [1 - sigmoid(logits[1]), sigmoid(logits[1])] : softmax(logits);
    if (p.indexOf(Math.max(...p)) === row.y) correct++;
    for (let c = 0; c < classes; c++) brier += (p[c] - (row.y === c ? 1 : 0)) ** 2 / classes;
    logLoss -= Math.log(Math.max(1e-12, p[row.y]));
  }
  return { accuracy: correct / rows.length, brier: brier / rows.length, logLoss: logLoss / rows.length, count: rows.length };
}
function mean(rows: Metrics[]): Metrics {
  return {
    accuracy: rows.reduce((s, r) => s + r.accuracy, 0) / rows.length,
    brier: rows.reduce((s, r) => s + r.brier, 0) / rows.length,
    logLoss: rows.reduce((s, r) => s + r.logLoss, 0) / rows.length,
    count: rows.reduce((s, r) => s + r.count, 0),
  };
}

/** Build paired features from identical 21-quote chronological windows. */
export function buildPairedSamples(windows: number[][], decimals: number[], indices: number[], labels: number[]): PairedSample[] {
  if (windows.length !== decimals.length || windows.length !== indices.length || windows.length !== labels.length) {
    throw new Error("paired_input_length_mismatch");
  }
  return windows.map((window, i) => ({
    index: indices[i], y: labels[i],
    compact: buildCompactV1Features(window, decimals[i]),
    challenger: buildDigitTransitionV1Features(window, decimals[i]),
  }));
}

/**
 * Paired chronological evaluation. Both models use exactly the same labels,
 * sample indices, fold boundaries, and training observations. Each scaler is
 * fitted on its fold's training data only. No future target enters features.
 */
export function evaluatePairedBenchmark(samples: PairedSample[], classes: 2 | 10): Benchmark {
  const fail = (reason: string): Benchmark => ({
    status: "insufficient_samples", folds: [], compactMean: null, challengerMean: null,
    brierImprovedFolds: 0, logLossImprovedFolds: 0, accuracyImproved: false, passed: false, reason,
  });
  if (!Array.isArray(samples) || samples.length < 1000) return fail("need_at_least_1000_aligned_samples");
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!Number.isSafeInteger(s.index) || (i > 0 && s.index <= samples[i - 1].index) ||
        !Number.isInteger(s.y) || s.y < 0 || s.y >= classes ||
        s.compact.length !== 76 || s.challenger.length !== 176 ||
        s.compact.some(v => !Number.isFinite(v)) || s.challenger.some(v => !Number.isFinite(v)) ||
        s.compact.some((v, j) => v !== s.challenger[j])) return fail("invalid_or_misaligned_paired_samples");
  }
  const folds: Benchmark["folds"] = [];
  for (const cut of [0.55, 0.65, 0.75]) {
    const end = Math.floor(samples.length * cut);
    const testEnd = Math.min(samples.length, Math.floor(samples.length * (cut + 0.1)));
    const train = samples.slice(0, Math.max(0, end - 1));
    const test = samples.slice(end, testEnd);
    if (train.length < 300 || test.length < 100 || train[train.length - 1].index >= test[0].index) return fail("chronological_partition_too_small_or_overlapping");
    const compactTrain = train.map(s => ({ x: s.compact, y: s.y, index: s.index }));
    const challengerTrain = train.map(s => ({ x: s.challenger, y: s.y, index: s.index }));
    const compactTest = test.map(s => ({ x: s.compact, y: s.y, index: s.index }));
    const challengerTest = test.map(s => ({ x: s.challenger, y: s.y, index: s.index }));
    const compactScaler = fitScaler(compactTrain), challengerScaler = fitScaler(challengerTrain);
    const compactMetrics = evaluate(applyScaler(compactTest, compactScaler), fit(applyScaler(compactTrain, compactScaler), classes), classes);
    const challengerMetrics = evaluate(applyScaler(challengerTest, challengerScaler), fit(applyScaler(challengerTrain, challengerScaler), classes), classes);
    folds.push({
      trainCount: train.length, testCount: test.length, compact: compactMetrics, challenger: challengerMetrics,
      brierImproved: challengerMetrics.brier < compactMetrics.brier * 0.98,
      logLossImproved: challengerMetrics.logLoss < compactMetrics.logLoss,
      accuracyDelta: challengerMetrics.accuracy - compactMetrics.accuracy,
    });
  }
  const compactMean = mean(folds.map(f => f.compact));
  const challengerMean = mean(folds.map(f => f.challenger));
  const brierImprovedFolds = folds.filter(f => f.brierImproved).length;
  const logLossImprovedFolds = folds.filter(f => f.logLossImproved).length;
  const accuracyImproved = challengerMean.accuracy >= compactMean.accuracy + 0.01;
  const passed = folds.length === 3 && brierImprovedFolds >= 2 && logLossImprovedFolds >= 2 && accuracyImproved;
  return { status: "evaluated", folds, compactMean, challengerMean, brierImprovedFolds, logLossImprovedFolds, accuracyImproved, passed, reason: passed ? "strict_paired_improvement_gate_passed" : "strict_paired_improvement_gate_not_met" };
}
