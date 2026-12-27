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
  const finalLagGroup = features.slice(13 + 4 * 10, 13 + 5 * 10);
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
