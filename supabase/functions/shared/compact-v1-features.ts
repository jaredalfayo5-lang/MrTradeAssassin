/**
 * Canonical compact-v1 feature builder shared by training, server inference,
 * and browser-side inference. Input is exactly LOOKBACK + 1 chronological ticks.
 */
export const COMPACT_V1_LOOKBACK = 20;
export const COMPACT_V1_FEATURE_COUNT = 76;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function buildCompactV1Features(window: number[], decimals: number): number[] {
  if (!Array.isArray(window) || window.length !== COMPACT_V1_LOOKBACK + 1 ||
      !Number.isInteger(decimals) || decimals < 0 || decimals > 10 ||
      window.some(value => !Number.isFinite(value) || value <= 0)) {
    throw new Error("invalid_compact_v1_feature_window");
  }
  const scale = Math.max(1e-12, Math.abs(window[window.length - 1]));
  const returns = window.slice(1).map((value, index) =>
    clamp((value - window[index]) / scale * 10000, -8, 8));
  const recentReturns = returns.slice(-12);
  while (recentReturns.length < 12) recentReturns.unshift(0);
  const recent = returns.slice(-10);
  const mean = recent.reduce((sum, value) => sum + value, 0) / Math.max(1, recent.length);
  const variance = recent.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, recent.length);
  const digit = (quote: number) => {
    const formatted = quote.toFixed(decimals);
    return Number(formatted[formatted.length - 1]);
  };
  const lagDigits = window.slice(-5).map(digit);
  while (lagDigits.length < 5) lagDigits.unshift(0);
  const oneHot = lagDigits.flatMap(value =>
    Array.from({ length: 10 }, (_, index) => value === index ? 1 : 0));
  const counts = Array(10).fill(0);
  for (const quote of window) counts[digit(quote)]++;
  const frequencies = counts.map(count => count / window.length);
  const high = Math.max(...window), low = Math.min(...window);
  const range = Math.max(1e-12, high - low);
  const features = [
    ...recentReturns,
    mean,
    Math.sqrt(variance),
    (window[window.length - 1] - low) / range,
    ...oneHot,
    ...frequencies,
    (window[window.length - 1] - window[0]) / scale * 1000,
  ];
  if (features.length !== COMPACT_V1_FEATURE_COUNT || features.some(value => !Number.isFinite(value))) {
    throw new Error("compact_v1_feature_schema_mismatch");
  }
  return features;
}
