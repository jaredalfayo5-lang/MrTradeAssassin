/**
 * Internal supervised-model specialist used only by the Hybrid Prediction Engine.
 *
 * This module returns a model candidate, never an authorized trading signal.
 * The Hybrid Prediction Engine must apply live technical, adaptive-regime and
 * validation gates before any bot or scanner can consume the candidate.
 */
export type AIBotId = 'over-under' | 'even-odd' | 'matches-differs' | 'rise-fall';
export type AIPrediction = {
    type: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD' | 'DIGITMATCH' | 'DIGITDIFF' | 'CALL' | 'PUT';
    barrier?: string;
    score: number;
    detail: string;
    validationAccuracy: number;
    validationBrier: number;
    modelVersion?: string;
    predictedClass?: number;
    probabilities?: number[];
};
type Sample = { x: number[]; digit: number; up: number };
type Model = {
    digitWeights: number[][];
    directionWeights: number[];
    digitAccuracy: number;
    digitBrier: number;
    directionAccuracy: number;
    directionBrier: number;
    trainedAt: number;
    sampleCount: number;
};
const LOOKBACK = 20;
const HORIZON = 1;
const FEATURE_COUNT = 76;
const STRIDE = 5;
const MIN_SAMPLES = 400;
// Minimum live quotes required by the exact feature and forward-label window.
export const MIN_LIVE_TICKS = LOOKBACK + HORIZON + 2;
type CachedModel = { model: Model; trainedLength: number; lastQuote: number };
const CACHE = new Map<string, CachedModel>();
type ValidatedArtifact = { family: AIBotId; weights: number[] | number[][]; normalization?: { mean: number[]; scale: number[] }; temperature?: number; validation_summary?: { meanAccuracy?: number; meanBrier?: number; passed?: boolean }; model_version?: string };
type RegistryModel = { model_name?: string; artifact?: ValidatedArtifact; feature_schema?: { features?: number; feature_version?: string; horizon?: number }; validation_summary?: { meanAccuracy?: number; meanBrier?: number; passed?: boolean }; model_version?: string };
const VALIDATED_MODELS = new Map<string, ValidatedArtifact>();
export function setValidatedModels(models: any[]) {
    VALIDATED_MODELS.clear();
    for (const model of Array.isArray(models) ? models as RegistryModel[] : []) {
        const parts = String(model?.model_name || '').split(':');
        const family = parts[0], symbol = parts[1];
        const artifact = model?.artifact as ValidatedArtifact | undefined;
        if (!symbol || !(['rise-fall', 'over-under', 'even-odd', 'matches-differs'] as AIBotId[]).includes(family as AIBotId) || !Array.isArray(artifact?.weights)) continue;
        if (model?.validation_summary?.passed !== true) continue;
        // Reject old or incompatible artifacts instead of applying mismatched weights.
        if (model.feature_schema?.features !== FEATURE_COUNT || model.feature_schema?.feature_version !== "compact-v1" || model.feature_schema?.horizon !== HORIZON) continue;
        const validWeights = family === "matches-differs"
            ? (artifact.weights as number[][]).length === 10 && (artifact.weights as number[][]).every(row => row.length === FEATURE_COUNT + 1)
            : (artifact.weights as number[]).length === FEATURE_COUNT + 1;
        if (!validWeights || !artifact.normalization || artifact.normalization.mean.length !== FEATURE_COUNT || artifact.normalization.scale.length !== FEATURE_COUNT) continue;
        VALIDATED_MODELS.set(symbol + ':' + family, { ...artifact, validation_summary: model.validation_summary, model_version: model.model_version });
    }
    return VALIDATED_MODELS.size;
}
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const sigmoid = (value: number) => 1 / (1 + Math.exp(-clamp(value, -20, 20)));
const softmax = (values: number[]) => {
    const max = Math.max(...values);
    const exps = values.map(value => Math.exp(clamp(value - max, -30, 0)));
    const total = exps.reduce((sum, value) => sum + value, 0) || 1;
    return exps.map(value => value / total);
};
function getDigit(quote: number, decimals: number) {
    const text = quote.toFixed(clamp(decimals, 0, 10));
    return Number(text[text.length - 1]);
}
function features(quotes: number[], index: number, decimals: number) {
    const window = quotes.slice(index - LOOKBACK, index + 1);
    const scale = Math.max(1e-12, window[window.length - 1]);
    const returns = window.slice(1).map((value, i) => clamp((value - window[i]) / scale * 10000, -8, 8));
    const result = returns.slice(-12);
    while (result.length < 12) result.unshift(0);
    const recent = returns.slice(-10);
    const mean = recent.reduce((a, b) => a + b, 0) / Math.max(1, recent.length);
    const variance = recent.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, recent.length);
    // Keep inference feature ordering identical to the trained registry artifact.
    const lagDigits = window.slice(-5).map(value => getDigit(value, decimals));
    while (lagDigits.length < 5) lagDigits.unshift(0);
    const digitOneHot = lagDigits.flatMap(digit => Array.from({ length: 10 }, (_, value) => digit === value ? 1 : 0));
    const digitCounts = Array(10).fill(0);
    for (const value of window) digitCounts[getDigit(value, decimals)]++;
    const digitFrequencies = digitCounts.map(count => count / window.length);
    const high = Math.max(...window), low = Math.min(...window);
    const range = Math.max(1e-12, high - low);
    return [...result, mean, Math.sqrt(variance), (window[window.length - 1] - low) / range, ...digitOneHot, ...digitFrequencies, (window[window.length - 1] - window[0]) / scale * 1000];
}
function buildSamples(quotes: number[], decimals: number): Sample[] {
    const samples: Sample[] = [];
    for (let i = LOOKBACK; i + HORIZON < quotes.length; i += STRIDE) {
        const now = quotes[i], future = quotes[i + HORIZON];
        if (!(now > 0) || !(future > 0)) continue;
        samples.push({ x: features(quotes, i, decimals), digit: getDigit(quotes[i + 1], decimals), up: future > now ? 1 : 0 });
    }
    return samples;
}
function trainSoftmax(samples: Sample[], classes: number, epochs = 20) {
    const dimensions = samples[0]?.x.length || 0;
    const weights = Array.from({ length: classes }, () => Array(dimensions + 1).fill(0));
    const rate = 0.035;
    for (let epoch = 0; epoch < epochs; epoch++) {
        const gradients = weights.map(() => Array(dimensions + 1).fill(0));
        for (const sample of samples) {
            const logits = weights.map(row => row[0] + sample.x.reduce((sum, value, i) => sum + value * row[i + 1], 0));
            const probs = softmax(logits);
            for (let c = 0; c < classes; c++) {
                const error = probs[c] - (sample.digit === c ? 1 : 0);
                gradients[c][0] += error;
                for (let j = 0; j < dimensions; j++) gradients[c][j + 1] += error * sample.x[j];
            }
        }
        const step = rate / Math.max(1, samples.length);
        for (let c = 0; c < classes; c++) for (let j = 0; j <= dimensions; j++) {
            const regularization = j === 0 ? 0 : 0.002 * weights[c][j];
            weights[c][j] -= step * (gradients[c][j] + regularization * samples.length);
        }
    }
    return weights;
}
function trainBinary(samples: Sample[], epochs = 55) {
    const dimensions = samples[0]?.x.length || 0;
    const weights = Array(dimensions + 1).fill(0);
    const rate = 0.04;
    for (let epoch = 0; epoch < epochs; epoch++) {
        const gradients = Array(dimensions + 1).fill(0);
        for (const sample of samples) {
            const probability = sigmoid(weights[0] + sample.x.reduce((sum, value, i) => sum + value * weights[i + 1], 0));
            const error = probability - sample.up;
            gradients[0] += error;
            for (let j = 0; j < dimensions; j++) gradients[j + 1] += error * sample.x[j];
        }
        const step = rate / Math.max(1, samples.length);
        for (let j = 0; j < weights.length; j++) weights[j] -= step * (gradients[j] + (j ? 0.002 * weights[j] * samples.length : 0));
    }
    return weights;
}
function predictSoftmax(weights: number[][], x: number[], temperature = 1) {
    return softmax(weights.map(row => (row[0] + x.reduce((sum, value, i) => sum + value * row[i + 1], 0)) / temperature));
}
function predictBinary(weights: number[], x: number[], temperature = 1) {
    return sigmoid((weights[0] + x.reduce((sum, value, i) => sum + value * weights[i + 1], 0)) / temperature);
}
function trainAndValidate(samples: Sample[]): Model | null {
    if (samples.length < MIN_SAMPLES) return null;
    const split = Math.floor(samples.length * 0.75);
    // Leave a horizon-sized gap so training labels cannot overlap the validation boundary.
    const train = samples.slice(0, Math.max(0, split - 3));
    const validation = samples.slice(split);
    if (train.length < 300 || validation.length < 100) return null;
    const digitWeights = trainSoftmax(train, 10);
    const directionWeights = trainBinary(train);
    let digitCorrect = 0, digitBrier = 0, directionCorrect = 0, directionBrier = 0;
    for (const sample of validation) {
        const digitProbabilities = predictSoftmax(digitWeights, sample.x);
        const digitGuess = digitProbabilities.indexOf(Math.max(...digitProbabilities));
        if (digitGuess === sample.digit) digitCorrect++;
        digitBrier += digitProbabilities.reduce((sum, probability, digit) => sum + (probability - (digit === sample.digit ? 1 : 0)) ** 2, 0) / 10;
        const upProbability = predictBinary(directionWeights, sample.x);
        if ((upProbability >= 0.5 ? 1 : 0) === sample.up) directionCorrect++;
        directionBrier += (upProbability - sample.up) ** 2;
    }
    const digitAccuracy = digitCorrect / validation.length;
    const digitScore = digitBrier / validation.length;
    const directionScore = directionCorrect / validation.length;
    const directionError = directionBrier / validation.length;
    return {
        digitWeights: trainSoftmax(samples, 10),
        directionWeights: trainBinary(samples),
        digitAccuracy, digitBrier: digitScore, directionAccuracy: directionScore, directionBrier: directionError,
        trainedAt: Date.now(), sampleCount: samples.length,
    };
}
function getModel(symbol: string, quotes: number[], decimals: number) {
    if (quotes.length < 2050) return null;
    const cached = CACHE.get(symbol);
    // Keep inference cheap on every tick. Retrain on a time cadence rather than
    // a length delta: the 5,000-tick ring buffer stops growing once full.
    const shouldTrain = !cached || Date.now() - cached.model.trainedAt >= 60000;
    if (!shouldTrain && cached) return cached.model;
    const samples = buildSamples(quotes, decimals);
    const model = trainAndValidate(samples);
    if (!model) return null;
    CACHE.set(symbol, { model, trainedLength: quotes.length, lastQuote: quotes[quotes.length - 1] });
    return model;
}
export function predictWithAI(symbol: string, botId: AIBotId, quotes: number[], decimals: number): AIPrediction | null {
    const artifact = VALIDATED_MODELS.get(symbol + ':' + botId);
    if (!artifact || quotes.length < LOOKBACK + HORIZON + 2) return null;
    const rawFeatures = features(quotes, quotes.length - 1, decimals);
    const normalization = artifact.normalization!;
    if (rawFeatures.length !== FEATURE_COUNT) return null;
    const x = rawFeatures.map((value, index) => clamp((value - normalization.mean[index]) / Math.max(1e-6, normalization.scale[index]), -5, 5));
    const accuracy = Number(artifact.validation_summary?.meanAccuracy || 0);
    const brier = Number(artifact.validation_summary?.meanBrier || 1);
    const temperature = clamp(Number(artifact.temperature || 1), 0.5, 3);
    let type: AIPrediction['type'] | null = null;
    let barrier: string | undefined;
    let confidence = 0;
    let predictedClass = 0;
    let classProbabilities: number[] = [];
    if (botId === 'matches-differs') {
        const probabilities = predictSoftmax(artifact.weights as number[][], x, temperature);
        const digit = probabilities.indexOf(Math.max(...probabilities));
        predictedClass = digit;
        classProbabilities = probabilities;
        // The most likely digit's probability cannot be below 10% across ten classes.
        // Therefore a <=5% threshold made DIGITDIFF mathematically unreachable.
        // When no sufficiently strong exact-match edge exists, evaluate the complementary
        // differs probability; the proposal payout gate still decides whether to buy.
        if (probabilities[digit] >= 0.18) { type = 'DIGITMATCH'; barrier = String(digit); confidence = probabilities[digit]; }
        else { type = 'DIGITDIFF'; barrier = String(digit); confidence = 1 - probabilities[digit]; }
    } else {
        const probability = predictBinary(artifact.weights as number[], x, temperature);
        classProbabilities = [1 - probability, probability];
        confidence = Math.max(probability, 1 - probability);
        if (botId === 'rise-fall') {
            if (probability >= 0.62) { type = 'CALL'; predictedClass = 1; } else if (probability <= 0.38) { type = 'PUT'; predictedClass = 0; }
        } else if (botId === 'over-under') {
            if (probability >= 0.60) { type = 'DIGITOVER'; barrier = '4'; predictedClass = 1; } else if (probability <= 0.40) { type = 'DIGITUNDER'; barrier = '5'; predictedClass = 0; }
        } else {
            if (probability >= 0.60) { type = 'DIGITEVEN'; predictedClass = 1; } else if (probability <= 0.40) { type = 'DIGITODD'; predictedClass = 0; }
        }
    }
    if (!type) return null;
    const score = Math.round(confidence * 100);
    return { type, barrier, score, validationAccuracy: accuracy, validationBrier: brier, modelVersion: artifact.model_version, predictedClass, probabilities: classProbabilities, detail: 'Validated registry model ' + (artifact.model_version || 'current') + ' · ' + symbol + ' · ' + botId + ' · walk-forward accuracy ' + (accuracy * 100).toFixed(1) + '% · Brier ' + brier.toFixed(4) + ' · model confidence ' + score + '%' };
}
