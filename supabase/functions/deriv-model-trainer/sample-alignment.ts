/**
 * Return every feature index whose target is exactly HORIZON ticks ahead.
 * For one-tick training, indices must be contiguous so online baselines see
 * the same one-tick target sequence as the trained model.
 */
export function buildOneTickSampleIndices(
  quoteCount: number,
  lookback: number,
  horizon = 1,
): number[] {
  if (!Number.isInteger(quoteCount) || quoteCount < 0) {
    throw new Error("quoteCount must be a non-negative integer");
  }
  if (!Number.isInteger(lookback) || lookback < 1) {
    throw new Error("lookback must be a positive integer");
  }
  if (!Number.isInteger(horizon) || horizon < 1) {
    throw new Error("horizon must be a positive integer");
  }

  const indices: number[] = [];
  for (let index = lookback; index + horizon < quoteCount; index++) {
    indices.push(index);
  }
  return indices;
}
