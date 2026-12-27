export type BaselineMetrics = { brier: number; logLoss: number; accuracy: number; count: number };

function score(actual: number[], forecasts: number[][]): BaselineMetrics {
  let brier = 0, logLoss = 0, correct = 0;
  for (let i = 0; i < actual.length; i++) {
    const p = forecasts[i], target = actual[i];
    if ((p[1] >= p[0] ? 1 : 0) === target) correct++;
    brier += ((p[0] - (target === 0 ? 1 : 0)) ** 2 + (p[1] - (target === 1 ? 1 : 0)) ** 2) / 2;
    logLoss -= Math.log(Math.max(1e-12, p[target]));
  }
  const count = Math.max(1, actual.length);
  return { brier: brier / count, logLoss: logLoss / count, accuracy: correct / count, count: actual.length };
}

function conditionalDirectionProbabilities(counts: number[]): number[] {
  const total = counts[0] + counts[1] + counts[2] + 3;
  const down = (counts[0] + 1) / total;
  const up = (counts[1] + 1) / total;
  const nonTie = down + up;
  return [down / nonTie, up / nonTie];
}

/**
 * Rise/Fall baselines retain unchanged ticks as a third Markov state. A
 * forecast for tick i is emitted before quote[i + 1] is inspected. Ties update
 * Markov transitions but are not scored as Rise/Fall outcomes and do not enter
 * the rolling directional-frequency window. Any cadence gap resets history.
 */
export function compareRiseFallBaselinesWithTies(
  epochs: number[],
  quotes: number[],
  startIndex: number,
  testIndices: number[],
  maximumGapSeconds: number,
  windowSize = 200,
): { rollingFrequency: BaselineMetrics; markovTransition: BaselineMetrics } {
  if (!Array.isArray(epochs) || !Array.isArray(quotes) || epochs.length !== quotes.length || epochs.length < 2) {
    throw new Error("epochs and quotes must be equal-length arrays with at least two ticks");
  }
  if (epochs.some((v, i) => !Number.isSafeInteger(v) || v <= 0 || (i > 0 && v <= epochs[i - 1]))) {
    throw new Error("epochs must be positive, safe, and strictly increasing");
  }
  if (quotes.some(v => !Number.isFinite(v) || v <= 0)) throw new Error("quotes must be finite positive numbers");
  if (!Number.isFinite(maximumGapSeconds) || maximumGapSeconds <= 0) throw new Error("maximumGapSeconds must be positive");
  if (!Number.isInteger(windowSize) || windowSize < 1) throw new Error("windowSize must be positive");
  if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex >= quotes.length - 1) throw new Error("startIndex must identify a valid transition");
  if (!Array.isArray(testIndices) || !testIndices.length ||
      testIndices.some((v, i) => !Number.isInteger(v) || v < startIndex || v >= quotes.length - 1 ||
        (i > 0 && v <= testIndices[i - 1]))) {
    throw new Error("testIndices must be non-empty, strictly increasing transition indices");
  }
  const testSet = new Set(testIndices);
  const actual: number[] = [], rollingForecasts: number[][] = [], markovForecasts: number[][] = [];
  let transitions = Array.from({ length: 3 }, () => Array(3).fill(0));
  let rollingCounts = [0, 0], rollingQueue: number[] = [], previous: number | null = null;
  const fallback = () => {
    const down = rollingCounts[0] + 1, up = rollingCounts[1] + 1;
    return [down / (down + up), up / (down + up)];
  };

  const lastTestIndex = testIndices[testIndices.length - 1];
  for (let index = startIndex; index <= lastTestIndex; index++) {
    if (epochs[index + 1] - epochs[index] > maximumGapSeconds) {
      transitions = Array.from({ length: 3 }, () => Array(3).fill(0));
      rollingCounts = [0, 0]; rollingQueue = []; previous = null;
      // The quote change spanning an outage is not a one-tick observation.
      // Do not score it or feed it into either baseline's history.
      continue;
    }
    if (testSet.has(index)) {
      // Emit both forecasts using prior history before reading the target quote.
      const rolling = fallback();
      const row = previous === null ? null : transitions[previous];
      const markov = row && row.reduce((sum, value) => sum + value, 0) > 0
        ? conditionalDirectionProbabilities(row)
        : rolling;
      rollingForecasts.push(rolling);
      markovForecasts.push(markov);
      const target = quotes[index + 1] > quotes[index] ? 1 : quotes[index + 1] < quotes[index] ? 0 : 2;
      if (target === 2) throw new Error("testIndices must identify non-tie Rise/Fall targets");
      actual.push(target);
    }

    const outcome = quotes[index + 1] > quotes[index] ? 1 : quotes[index + 1] < quotes[index] ? 0 : 2;
    if (previous !== null) transitions[previous][outcome]++;
    previous = outcome;
    if (outcome !== 2) {
      rollingQueue.push(outcome); rollingCounts[outcome]++;
      if (rollingQueue.length > windowSize) rollingCounts[rollingQueue.shift()!]--;
    }
  }
  return {
    rollingFrequency: score(actual, rollingForecasts),
    markovTransition: score(actual, markovForecasts),
  };
}
