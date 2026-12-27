/**
 * Build one-tick samples only when the entire feature window and its forward
 * target belong to one uninterrupted run of market ticks.
 *
 * The expected cadence is inferred robustly from the median positive epoch
 * delta. A gap greater than three median intervals starts a new segment.
 */
export function buildOneTickSampleIndices(
  epochs: number[],
  lookback: number,
  horizon = 1,
): { indices: number[]; expectedIntervalSeconds: number; maximumGapSeconds: number; skippedGapWindows: number } {
  if (!Array.isArray(epochs) || epochs.some(epoch => !Number.isSafeInteger(epoch) || epoch <= 0)) {
    throw new Error("epochs must contain positive safe integer timestamps");
  }
  if (!Number.isInteger(lookback) || lookback < 1) {
    throw new Error("lookback must be a positive integer");
  }
  if (!Number.isInteger(horizon) || horizon < 1) {
    throw new Error("horizon must be a positive integer");
  }
  for (let index = 1; index < epochs.length; index++) {
    if (epochs[index] <= epochs[index - 1]) {
      throw new Error("epochs must be strictly increasing with no duplicates");
    }
  }

  const deltas = epochs.slice(1).map((epoch, index) => epoch - epochs[index]).sort((a, b) => a - b);
  const middle = Math.floor(deltas.length / 2);
  const expectedIntervalSeconds = deltas.length === 0
    ? 0
    : deltas.length % 2 === 0
    ? (deltas[middle - 1] + deltas[middle]) / 2
    : deltas[middle];
  const maximumGapSeconds = expectedIntervalSeconds > 0 ? expectedIntervalSeconds * 3 : 0;

  const indices: number[] = [];
  let skippedGapWindows = 0;
  for (let index = lookback; index + horizon < epochs.length; index++) {
    let contiguous = true;
    for (let edge = index - lookback + 1; edge <= index + horizon; edge++) {
      if (epochs[edge] - epochs[edge - 1] > maximumGapSeconds) {
        contiguous = false;
        break;
      }
    }
    if (contiguous) indices.push(index);
    else skippedGapWindows++;
  }

  return { indices, expectedIntervalSeconds, maximumGapSeconds, skippedGapWindows };
}
