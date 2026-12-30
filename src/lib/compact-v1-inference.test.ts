import { inferCompactV1Contract } from "./compact-v1-inference.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};
function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const zeros = Array(76).fill(0);
const binaryWeights = (bias: number) => [bias, ...Array(76).fill(0)];
const multiclassWeights = (biasIndex: number) => Array.from({ length: 10 }, (_, i) => [i === biasIndex ? 2 : 0, ...Array(76).fill(0)]);

registerTest("maps binary families consistently to their contract and complementary probability", () => {
  const cases = [
    ["rise-fall", 1, "rise", "CALL", undefined, 1],
    ["rise-fall", -1, "fall", "PUT", undefined, 0],
    ["over-under", 1, "over", "DIGITOVER", "4", 1],
    ["over-under", -1, "under", "DIGITUNDER", "5", 0],
    ["even-odd", 1, "even", "DIGITEVEN", undefined, 1],
    ["even-odd", -1, "odd", "DIGITODD", undefined, 0],
  ] as const;
  for (const [family, bias, direction, code, barrier, predictedClass] of cases) {
    const result = inferCompactV1Contract(family, binaryWeights(bias), zeros, 1);
    assert(result !== null, family + " did not produce a contract");
    assert(result.direction === direction && result.contractCode === code, family + " mapping mismatch");
    assert(result.barrier === barrier, family + " barrier mismatch");
    assert(result.predictedClass === predictedClass, family + " class mismatch");
    assert(Math.abs(result.probability - (bias > 0 ? 1 / (1 + Math.exp(-1)) : 1 / (1 + Math.exp(-1)))) < 1e-12,
      family + " selected probability mismatch");
  }
});

registerTest("maps ten-class match and differs probabilities with one canonical barrier", () => {
  const match = inferCompactV1Contract("matches-differs", multiclassWeights(7), zeros, 1);
  assert(match !== null, "expected a match contract");
  assert(match.contractCode === "DIGITMATCH" && match.direction === "matches" && match.barrier === "7",
    "match mapping mismatch");
  assert(match.predictedClass === 7 && Math.abs(match.probability - match.probabilities[7]) < 1e-12,
    "match probability mismatch");
  const differsWeights = Array.from({ length: 10 }, () => [0, ...Array(76).fill(0)]);
  const differs = inferCompactV1Contract("matches-differs", differsWeights, zeros, 1);
  assert(differs !== null, "expected a differs contract");
  assert(differs.contractCode === "DIGITDIFF" && differs.direction === "differs" && differs.barrier === "0",
    "differs mapping mismatch");
  assert(Math.abs(differs.probability - (1 - differs.probabilities[0])) < 1e-12,
    "differs complementary probability mismatch");
});

registerTest("fails closed for invalid features, weights and temperatures", () => {
  assert(inferCompactV1Contract("rise-fall", binaryWeights(1), zeros.slice(1), 1) === null, "short features accepted");
  assert(inferCompactV1Contract("rise-fall", binaryWeights(1), [NaN, ...zeros.slice(1)], 1) === null, "NaN feature accepted");
  assert(inferCompactV1Contract("rise-fall", binaryWeights(1).slice(1), zeros, 1) === null, "short weights accepted");
  assert(inferCompactV1Contract("rise-fall", binaryWeights(1), zeros, NaN) === null, "NaN temperature accepted");
  assert(inferCompactV1Contract("rise-fall", binaryWeights(1), zeros, 0.49) === null, "out-of-range temperature accepted");
  assert(inferCompactV1Contract("rise-fall", [0, ...Array(76).fill(Number.MAX_VALUE)], Array(76).fill(5), 1) === null, "overflowed logit accepted");
});
