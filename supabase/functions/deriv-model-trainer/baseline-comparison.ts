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

  const rollingForecasts: number[][] = [];
  const markovForecasts: number[][] = [];
  let transitions = Array.from({ length: classes }, () => Array(classes).fill(0));
  let rollingCounts = Array(classes).fill(0);
  let rollingQueue: number[] = [];
  let previous: number | null = null;
  let previousIndex: number | undefined;

  const resetHistory = () => {
    transitions = Array.from({ length: classes }, () => Array(classes).fill(0));
    rollingCounts = Array(classes).fill(0);
    rollingQueue = [];
    previous = null;
  };
  const addObservedLabel = (label: number) => {
    if (previous !== null) transitions[previous][label]++;
    rollingQueue.push(label);
    rollingCounts[label]++;
    if (rollingQueue.length > windowSize) rollingCounts[rollingQueue.shift()!]--;
    previous = label;
  };

  // Replay training outcomes chronologically. Any omitted sample index marks
  // a real discontinuity, so neither frequency nor transition history may
  // carry across it.
  for (let index = 0; index < trainingLabels.length; index++) {
    const sampleIndex = trainingIndices?.[index];
    if (sampleIndex !== undefined && previousIndex !== undefined &&
        sampleIndex !== previousIndex + 1) resetHistory();
    addObservedLabel(trainingLabels[index]);
    if (sampleIndex !== undefined) previousIndex = sampleIndex;
  }

  for (let index = 0; index < testLabels.length; index++) {
    const actual = testLabels[index];
    const currentIndex = testIndices?.[index];
    // A collection gap invalidates all history, not just the last Markov state.
    if (currentIndex !== undefined && previousIndex !== undefined &&
        currentIndex !== previousIndex + 1) resetHistory();

    // Emit forecasts strictly before observing this test outcome.
    const rolling = smoothedProbabilities(rollingCounts);
    const row = previous === null ? [] : transitions[previous];
    const observed = row.reduce((sum: number, value: number) => sum + value, 0);
    rollingForecasts.push(rolling);
    markovForecasts.push(observed ? smoothedProbabilities(row) : rolling);

    addObservedLabel(actual);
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
