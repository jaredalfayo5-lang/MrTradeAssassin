export type CompactV1Family = "rise-fall" | "over-under" | "even-odd" | "matches-differs";
export type CompactV1InferenceResult = {
  direction: "rise" | "fall" | "over" | "under" | "even" | "odd" | "matches" | "differs";
  contractCode: "CALL" | "PUT" | "DIGITOVER" | "DIGITUNDER" | "DIGITEVEN" | "DIGITODD" | "DIGITMATCH" | "DIGITDIFF";
  barrier?: string;
  probability: number;
  predictedClass: number;
  probabilities: number[];
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const sigmoid = (value: number) => 1 / (1 + Math.exp(-clamp(value, -20, 20)));
const softmax = (values: number[]) => {
  const max = Math.max(...values);
  const exps = values.map(value => Math.exp(clamp(value - max, -30, 0)));
  const total = exps.reduce((sum, value) => sum + value, 0) || 1;
  return exps.map(value => value / total);
};

/** Single canonical probability-to-contract mapping for browser and server inference. */
export function inferCompactV1Contract(
  family: CompactV1Family,
  weights: number[] | number[][],
  normalizedFeatures: number[],
  temperature = 1,
): CompactV1InferenceResult | null {
  if (!Number.isFinite(temperature) || temperature < 0.5 || temperature > 3 ||
      normalizedFeatures.length !== 76 || !normalizedFeatures.every(Number.isFinite)) return null;

  if (family === "matches-differs") {
    if (!Array.isArray(weights) || weights.length !== 10 ||
        !weights.every(row => Array.isArray(row) && row.length === 77 && row.every(Number.isFinite))) return null;
    const logits = (weights as number[][]).map(row =>
      (row[0] + normalizedFeatures.reduce((sum, value, index) => sum + value * row[index + 1], 0)) / temperature);
    if (!logits.every(Number.isFinite)) return null;
    const probabilities = softmax(logits);
    const predictedClass = probabilities.indexOf(Math.max(...probabilities));
    if (predictedClass < 0) return null;
    if (probabilities[predictedClass] >= 0.18) {
      return { direction: "matches", contractCode: "DIGITMATCH", barrier: String(predictedClass),
        probability: probabilities[predictedClass], predictedClass, probabilities };
    }
    return { direction: "differs", contractCode: "DIGITDIFF", barrier: String(predictedClass),
      probability: 1 - probabilities[predictedClass], predictedClass, probabilities };
  }

  if (!Array.isArray(weights) || weights.length !== 77 || !weights.every(Number.isFinite)) return null;
  const logit = ((weights as number[])[0] + normalizedFeatures.reduce(
    (sum, value, index) => sum + value * (weights as number[])[index + 1], 0)) / temperature;
  if (!Number.isFinite(logit)) return null;
  const p = sigmoid(logit);
  const probabilities = [1 - p, p];
  if (family === "rise-fall") {
    if (p >= 0.62) return { direction: "rise", contractCode: "CALL", probability: p, predictedClass: 1, probabilities };
    if (p <= 0.38) return { direction: "fall", contractCode: "PUT", probability: 1 - p, predictedClass: 0, probabilities };
    return null;
  }
  if (family === "over-under") {
    if (p >= 0.60) return { direction: "over", contractCode: "DIGITOVER", barrier: "4", probability: p, predictedClass: 1, probabilities };
    if (p <= 0.40) return { direction: "under", contractCode: "DIGITUNDER", barrier: "5", probability: 1 - p, predictedClass: 0, probabilities };
    return null;
  }
  if (p >= 0.60) return { direction: "even", contractCode: "DIGITEVEN", probability: p, predictedClass: 1, probabilities };
  if (p <= 0.40) return { direction: "odd", contractCode: "DIGITODD", probability: 1 - p, predictedClass: 0, probabilities };
  return null;
}
