import { evaluatePairedBenchmark, type PairedSample } from "./digit-transition-benchmark-v1.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};
function assert(value: boolean, message: string) { if (!value) throw new Error(message); }
function samples(count: number): PairedSample[] {
  return Array.from({ length: count }, (_, i) => {
    const compact = Array.from({ length: 76 }, (_, j) => Math.sin((i + 1) * (j + 1) * 0.001));
    return { index: i + 20, y: i % 2, compact, challenger: [...compact, ...Array(100).fill(0.1)] };
  });
}

registerTest("paired benchmark uses identical chronological samples and refuses false approval", () => {
  const result = evaluatePairedBenchmark(samples(1200), 2);
  assert(result.status === "evaluated", "sufficient aligned data should be evaluated");
  assert(result.folds.length === 3, "exactly three chronological folds are required");
  assert(result.folds.every(f => f.trainCount > 0 && f.testCount > 0), "all folds need train and holdout samples");
  assert(result.folds.every(f => f.compact.count === f.challenger.count), "models must share identical holdout sizes");
  assert(result.passed === false, "identical-information challenger must not be automatically approved");
});

registerTest("paired benchmark rejects nonchronological or misaligned feature rows", () => {
  const unordered = samples(1200);
  unordered[500] = { ...unordered[500], index: unordered[499].index };
  assert(evaluatePairedBenchmark(unordered, 2).status === "insufficient_samples", "duplicate indices must be rejected");
  const mismatch = samples(1200);
  mismatch[400] = { ...mismatch[400], challenger: [...mismatch[400].challenger.slice(0, 175), 99] };
  assert(evaluatePairedBenchmark(mismatch, 2).status === "insufficient_samples", "different compact prefixes must be rejected");
});

registerTest("paired benchmark refuses insufficient holdout history", () => {
  assert(evaluatePairedBenchmark(samples(999), 2).status === "insufficient_samples", "short histories must not be evaluated");
});
