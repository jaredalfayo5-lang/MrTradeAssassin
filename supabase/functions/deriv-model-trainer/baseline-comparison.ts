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

export type SequentialBaselineForecasts = {
  rollingFrequency: number[][];
  markovTransition: number[][];
};

/**
 * Build online baseline forecasts. Each prediction is emitted before the
 * corresponding test label is added to history. Exposing forecasts separately
 * makes the no-look-ahead property directly testable.
 */
export function forecastSequentialBaselines(
  trainingLabels: number[],
  testLabels: number[],
  classes: number,
  windowSize = 200,
  trainingIndices?: number[],
  testIndices?: number[],
): SequentialBaselineForecasts {
  if (!Number.isInteger(classes) || classes < 2) throw new Error("classes must be an integer >= 2");
  if (!Number.isInteger(windowSize) || windowSize < 1) throw new Error("windowSize must be positive");
  const valid = (labels: number[]) => labels.every(label => Number.isInteger(label) && label >= 0 && label < classes);
  if (!Array.isArray(trainingLabels) || !Array.isArray(testLabels) ||
      !valid(trainingLabels) || !valid(testLabels)) {
    throw new Error("labels must be valid class indices");
  }
  if (!trainingLabels.length || !testLabels.length) throw new Error("training and test partitions must be non-empty");
  const validateIndices = (indices: number[] | undefined, expectedLength: number, name: string) => {
    if (indices === undefined) return;
    if (!Array.isArray(indices) || indices.length !== expectedLength ||
        indices.some((value, index) => !Number.isSafeInteger(value) || value < 0 ||
          (index > 0 && value <= indices[index - 1]))) {
      throw new Error(name + " must contain strictly increasing sample indices matching the labels");
    }
  };
  validateIndices(trainingIndices, trainingLabels.length, "trainingIndices");
  validateIndices(testIndices, testLabels.length, "testIndices");
  if ((trainingIndices === undefined) !== (testIndices === undefined)) {
    throw new Error("trainingIndices and testIndices must be provided together");
  }

  const history = [...trainingLabels];
  const rollingForecasts: number[][] = [];
  const markovForecasts: number[][] = [];
  const transitions = Array.from({ length: classes }, () => Array(classes).fill(0));
  for (let i = 1; i < history.length; i++) {
    const contiguous = trainingIndices === undefined || trainingIndices[i] === trainingIndices[i - 1] + 1;
    if (contiguous) transitions[history[i - 1]][history[i]]++;
  }

  const rollingCounts = Array(classes).fill(0);
  for (const label of history.slice(-windowSize)) rollingCounts[label]++;
  let rollingStart = Math.max(0, history.length - windowSize);

  let previous: number | null = history[history.length - 1];
  let previousIndex = trainingIndices?.[trainingIndices.length - 1];
  for (let index = 0; index < testLabels.length; index++) {
    const actual = testLabels[index];
    const currentIndex = testIndices?.[index];
    // Do not invent a Markov transition across omitted samples or collection gaps.
    if (currentIndex !== undefined && previousIndex !== undefined &&
        currentIndex !== previousIndex + 1) previous = null;

    // Both forecasts use history strictly prior to this test outcome.
    rollingForecasts.push(smoothedProbabilities(rollingCounts));
    const row = previous === null ? [] : transitions[previous];
    const observed = row.reduce((sum: number, value: number) => sum + value, 0);
    markovForecasts.push(observed ? smoothedProbabilities(row) : smoothedProbabilities(rollingCounts));

    if (previous !== null) transitions[previous][actual]++;
    history.push(actual);
    rollingCounts[actual]++;
    if (history.length - rollingStart > windowSize) {
      const expired = history[rollingStart++];
      rollingCounts[expired]--;
    }
    previous = actual;
    if (currentIndex !== undefined) previousIndex = currentIndex;
  }
  return { rollingFrequency: rollingForecasts, markovTransition: markovForecasts };
}

/** Online baselines: each test forecast is emitted before its outcome enters history. */
export function compareSequentialBaselines(
  trainingLabels: number[],
  testLabels: number[],
  classes: number,
  windowSize = 200,
  trainingIndices?: number[],
  testIndices?: number[],
) {
  const forecasts = forecastSequentialBaselines(
    trainingLabels, testLabels, classes, windowSize, trainingIndices, testIndices,
  );
  return {
    rollingFrequency: scoreForecasts(testLabels, forecasts.rollingFrequency),
    markovTransition: scoreForecasts(testLabels, forecasts.markovTransition),
  };
}
