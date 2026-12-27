export type TickWindowValidation = {
  valid: boolean;
  expectedIntervalSeconds: number;
  maximumGapSeconds: number;
  reason: "valid" | "insufficient_ticks" | "invalid_epoch" | "non_increasing_epoch" | "collection_gap";
};

/**
 * Validate the most recent tick window without assuming a fixed market cadence.
 * Median cadence is robust to one outage; any interval over 3x that cadence
 * invalidates the window instead of silently treating separated ticks as adjacent.
 */
export function validateContiguousTickWindow(
  epochs: number[],
  requiredCount: number,
): TickWindowValidation {
  if (!Number.isInteger(requiredCount) || requiredCount < 2) {
    throw new Error("requiredCount must be at least two");
  }
  if (!Array.isArray(epochs) || epochs.length < requiredCount) {
    return { valid: false, expectedIntervalSeconds: 0, maximumGapSeconds: 0, reason: "insufficient_ticks" };
  }
  const window = epochs.slice(-requiredCount);
  if (window.some(value => !Number.isFinite(value) || value <= 0)) {
    return { valid: false, expectedIntervalSeconds: 0, maximumGapSeconds: 0, reason: "invalid_epoch" };
  }
  const deltas = window.slice(1).map((value, index) => value - window[index]);
  if (deltas.some(delta => delta <= 0)) {
    return { valid: false, expectedIntervalSeconds: 0, maximumGapSeconds: 0, reason: "non_increasing_epoch" };
  }
  const sorted = [...deltas].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const expectedIntervalSeconds = sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
  const maximumGapSeconds = expectedIntervalSeconds * 3;
  if (deltas.some(delta => delta > maximumGapSeconds)) {
    return { valid: false, expectedIntervalSeconds, maximumGapSeconds, reason: "collection_gap" };
  }
  return { valid: true, expectedIntervalSeconds, maximumGapSeconds, reason: "valid" };
}
