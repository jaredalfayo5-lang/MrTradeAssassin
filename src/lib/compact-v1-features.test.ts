import { buildCompactV1Features, COMPACT_V1_FEATURE_COUNT } from "./compact-v1-features.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};
function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}
registerTest("compact-v1 produces exactly 76 finite ordered features", () => {
  const quotes = Array.from({ length: 21 }, (_, index) => 100 + index * 0.01 + Math.sin(index) * 0.03);
  const features = buildCompactV1Features(quotes, 2);
  assert(features.length === COMPACT_V1_FEATURE_COUNT, "feature count must remain 76");
  assert(features.every(Number.isFinite), "all features must be finite");
});
registerTest("compact-v1 includes the latest digit in the final lag one-hot group", () => {
  const quotes = Array.from({ length: 21 }, (_, index) => 100 + index * 0.01);
  const features = buildCompactV1Features(quotes, 2);
  const lastDigit = Number(quotes[20].toFixed(2).slice(-1));
  const finalLagGroup = features.slice(15 + 4 * 10, 15 + 5 * 10);
  assert(finalLagGroup[lastDigit] === 1 && finalLagGroup.reduce((a, b) => a + b, 0) === 1,
    "the last lag group must one-hot encode the latest quote digit");
});
registerTest("compact-v1 rejects invalid window length, quote values and precision", () => {
  let rejected = 0;
  for (const run of [
    () => buildCompactV1Features([1, 2], 2),
    () => buildCompactV1Features(Array(21).fill(Number.NaN), 2),
    () => buildCompactV1Features(Array(21).fill(1), 11),
  ]) { try { run(); } catch { rejected++; } }
  assert(rejected === 3, "invalid inputs must all be rejected");
});

function legacyCompactV1(window: number[], decimals: number): number[] {
  const digit = (quote: number) => Number(quote.toFixed(decimals).slice(-1));
  const scale = Math.max(1e-12, Math.abs(window[window.length - 1]));
  const returns = window.slice(1).map((value, index) =>
    Math.max(-8, Math.min(8, (value - window[index]) / scale * 10000)));
  const last = returns.slice(-12);
  while (last.length < 12) last.unshift(0);
  const recent = returns.slice(-10);
  const mean = recent.reduce((a, b) => a + b, 0) / Math.max(1, recent.length);
  const variance = recent.reduce((a, b) => a + (b - mean) * (b - mean), 0) /
    Math.max(1, recent.length);
  const lagDigits = window.slice(-5).map(digit);
  while (lagDigits.length < 5) lagDigits.unshift(0);
  const digitOneHot = lagDigits.flatMap(d => Array.from({ length: 10 }, (_, k) => d === k ? 1 : 0));
  const digitCounts = Array(10).fill(0);
  for (const quote of window) digitCounts[digit(quote)]++;
  const digitFrequencies = digitCounts.map(n => n / window.length);
  const high = Math.max(...window), low = Math.min(...window);
  const range = Math.max(1e-12, high - low);
  return [...last, mean, Math.sqrt(variance), (window[window.length - 1] - low) / range,
    ...digitOneHot, ...digitFrequencies,
    (window[window.length - 1] - window[0]) / scale * 1000];
}

registerTest("canonical compact-v1 is numerically identical to the pre-refactor trainer", () => {
  for (const decimals of [0, 1, 2, 3, 5]) {
    const unit = 10 ** -decimals;
    for (let seed = 0; seed < 12; seed++) {
      const quotes = Array.from({ length: 21 }, (_, index) => {
        const raw = 80 + seed * 0.73 + index * unit * (1 + (seed % 3)) +
          Math.sin(index * 0.71 + seed) * unit * 2.7;
        return Number(raw.toFixed(decimals));
      });
      const actual = buildCompactV1Features(quotes, decimals);
      const expected = legacyCompactV1(quotes, decimals);
      assert(actual.length === expected.length, "legacy feature dimension changed");
      for (let index = 0; index < expected.length; index++) {
        assert(Object.is(actual[index], expected[index]),
          `legacy feature mismatch at decimals=${decimals}, seed=${seed}, index=${index}`);
      }
    }
  }
});
