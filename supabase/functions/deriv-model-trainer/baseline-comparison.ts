export type BaselineMetrics = { brier: number; logLoss: number; accuracy: number; count: number };

function smoothedProbabilities(counts: number[], alpha = 1): number[] {
  const total = counts.reduce((sum, value) => sum + value, 0) + alpha * counts.length;
  return counts.map(value => (value + alpha) / total);
}

function scoreForecasts(actual: number[], forecasts: number[][]): BaselineMetrics {
  let brier = 0, logLoss = 0, correct = 0;
  for (let i = 0; i < actual.length; i++) {
    const probabilities = forecasts[i], target = actual[i];
    if (probabilities.indexOf(Math.max(...probabilities)) === target) correct++;
    for (let c = 0; c < probabilities.length; c++) {
      const error = probabilities[c] - (target === c ? 1 : 0);
      brier += error * error / probabilities.length;
    }
    logLoss -= Math.log(Math.max(1e-12, probabilities[target]));
  }
  const count = Math.max(1, actual.length);
  return { brier: brier / count, logLoss: logLoss / count, accuracy: correct / count, count: actual.length };
}

/** Online baselines: each test forecast is emitted before its outcome enters history. */
export function compareSequentialBaselines(trainingLabels: number[], testLabels: number[], classes: number, windowSize = 200) {
  if (!Number.isInteger(classes) || classes < 2) throw new Error("classes must be an integer >= 2");
  if (!Number.isInteger(windowSize) || windowSize < 1) throw new Error("windowSize must be positive");
  const valid = (labels: number[]) => labels.every(label => Number.isInteger(label) && label >= 0 && label < classes);
  if (!valid(trainingLabels) || !valid(testLabels)) throw new Error("labels must be valid class indices");
  if (!trainingLabels.length || !testLabels.length) throw new Error("training and test partitions must be non-empty");
  const history = [...trainingLabels], rollingForecasts: number[][] = [], markovForecasts: number[][] = [];
  const transitions = Array.from({ length: classes }, () => Array(classes).fill(0));
  for (let i = 1; i < history.length; i++) transitions[history[i - 1]][history[i]]++;
  const rollingCounts = Array(classes).fill(0);
  for (const label of history.slice(-windowSize)) rollingCounts[label]++;
  let rollingStart = Math.max(0, history.length - windowSize);
  for (let i = 0; i < testLabels.length; i++) {
    const previous = history[history.length - 1];
    rollingForecasts.push(smoothedProbabilities(rollingCounts));
    const row = transitions[previous];
    const observed = row.reduce((sum: number, value: number) => sum + value, 0);
    markovForecasts.push(observed ? smoothedProbabilities(row) : smoothedProbabilities(rollingCounts));
    const actual = testLabels[i];
    transitions[previous][actual]++;
    history.push(actual);
    rollingCounts[actual]++;
    if (history.length - rollingStart > windowSize) {
      const expired = history[rollingStart++];
      rollingCounts[expired]--;
    }
  }
  return { rollingFrequency: scoreForecasts(testLabels, rollingForecasts), markovTransition: scoreForecasts(testLabels, markovForecasts) };
}
