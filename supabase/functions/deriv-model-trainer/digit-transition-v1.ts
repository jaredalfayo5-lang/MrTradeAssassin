import { buildCompactV1Features, COMPACT_V1_FEATURE_COUNT, COMPACT_V1_LOOKBACK } from "../shared/compact-v1-features.ts";

/**
 * Experimental digit-transition challenger feature set.
 *
 * This deliberately remains separate from compact-v1: it adds a 10x10
 * Laplace-smoothed first-order digit transition matrix estimated only from
 * the supplied historical window. It is NOT runtime-compatible with the
 * production 76-feature artifact and must not be registered for inference.
 */
export const DIGIT_TRANSITION_V1_FEATURE_COUNT = COMPACT_V1_FEATURE_COUNT + 100;
export const DIGIT_TRANSITION_V1_SCHEMA = "compact-v1-plus-windowed-digit-transitions-v1";

function lastDigit(quote: number, decimals: number): number {
  const formatted = quote.toFixed(decimals);
  return Number(formatted[formatted.length - 1]);
}

export function buildDigitTransitionV1Features(window: number[], decimals: number): number[] {
  if (!Array.isArray(window) || window.length !== COMPACT_V1_LOOKBACK + 1 ||
      !Number.isInteger(decimals) || decimals < 0 || decimals > 10 ||
      window.some(value => !Number.isFinite(value) || value <= 0)) {
    throw new Error("invalid_digit_transition_v1_window");
  }

  const base = buildCompactV1Features(window, decimals);
  const digits = window.map(value => lastDigit(value, decimals));
  const counts = Array.from({ length: 10 }, () => Array(10).fill(0));
  const sourceTotals = Array(10).fill(0);

  // Only historical transitions inside the feature window are counted.
  // The final digit is the conditioning state for the next, unseen tick.
  for (let index = 0; index < digits.length - 1; index++) {
    const from = digits[index];
    const to = digits[index + 1];
    counts[from][to]++;
    sourceTotals[from]++;
  }

  const transitionProbabilities = counts.flatMap((row, source) => {
    const denominator = sourceTotals[source] + 10;
    return row.map(count => (count + 1) / denominator);
  });

  const features = [...base, ...transitionProbabilities];
  if (features.length !== DIGIT_TRANSITION_V1_FEATURE_COUNT ||
      features.some(value => !Number.isFinite(value)) ||
      transitionProbabilities.some(value => value < 0 || value > 1)) {
    throw new Error("digit_transition_v1_schema_mismatch");
  }
  return features;
}
