/**
 * Shared validated-model inference core for Alpha Bot and market intelligence.
 * This module returns a model candidate only; it never authorizes a trade.
 * The central AI Prediction Engine applies live technical, adaptive-regime,
 * model-validation and contract-specific gates before a candidate is surfaced.
 * This service intentionally lives outside the retired automated-bot UI.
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
const LOOKBACK = 20;
const HORIZON = 1;
const FEATURE_COUNT = 76;
// Minimum live quotes required by the exact feature and forward-label window.
export const MIN_LIVE_TICKS = LOOKBACK + HORIZON + 2;
type ValidatedArtifact = { family: AIBotId; weights: number[] | number[][]; normalization?: { mean: number[]; scale: number[] }; temperature?: number; training_decimals?: number; validation_summary?: { meanAccuracy?: number; meanBrier?: number; passed?: boolean }; model_version?: string };
type RegistryModel = { model_name?: string; artifact?: ValidatedArtifact; feature_schema?: { features?: number; feature_version?: string; horizon?: number; decimals?: number }; validation_summary?: { meanAccuracy?: number; meanBrier?: number; passed?: boolean }; model_version?: string };
const MODEL_FAMILIES: AIBotId[] = ['rise-fall', 'over-under', 'even-odd', 'matches-differs'];
const VALIDATED_MODELS = new Map<string, ValidatedArtifact>();
export function setValidatedModels(models: unknown[]): number {
    VALIDATED_MODELS.clear();
    const registryModels = Array.isArray(models) ? models as RegistryModel[] : [];
    for (const model of registryModels) {
        const parts = String(model?.model_name || '').split(':');
        const family = parts[0] as AIBotId;
        const symbol = parts[1] || '';
        const artifact = model?.artifact;
        const validation = model?.validation_summary;
        if (!symbol || !/^[A-Z0-9_]{2,20}$/.test(symbol) || !MODEL_FAMILIES.includes(family)) continue;
        if (!artifact || artifact.family !== family || !Array.isArray(artifact.weights)) continue;
        if (validation?.passed !== true) continue;
        if (!Number.isFinite(Number(validation.meanAccuracy)) || Number(validation.meanAccuracy) < 0 || Number(validation.meanAccuracy) > 1) continue;
        const maximumBrier = family === 'matches-differs' ? 2 : 1;
        if (!Number.isFinite(Number(validation.meanBrier)) || Number(validation.meanBrier) < 0 || Number(validation.meanBrier) > maximumBrier) continue;
        // Exact schema matching prevents a model trained with a different feature
        // ordering or forecast horizon from silently producing live predictions.
        if (model.feature_schema?.features !== FEATURE_COUNT || model.feature_schema?.feature_version !== 'compact-v1' || model.feature_schema?.horizon !== HORIZON) continue;
        if (!Number.isInteger(model.feature_schema?.decimals) || Number(model.feature_schema?.decimals) < 0 || Number(model.feature_schema?.decimals) > 10) continue;
        const validWeights = family === 'matches-differs'
            ? (artifact.weights as number[][]).length === 10
                && (artifact.weights as number[][]).every(row => Array.isArray(row) && row.length === FEATURE_COUNT + 1 && row.every(Number.isFinite))
            : (artifact.weights as number[]).length === FEATURE_COUNT + 1
                && (artifact.weights as number[]).every(Number.isFinite);
        const normalization = artifact.normalization;
        const validNormalization = Boolean(normalization)
            && normalization!.mean.length === FEATURE_COUNT
            && normalization!.scale.length === FEATURE_COUNT
            && normalization!.mean.every(Number.isFinite)
            && normalization!.scale.every(value => Number.isFinite(value) && value > 0);
        if (!validWeights || !validNormalization) continue;
        VALIDATED_MODELS.set(symbol + ':' + family, {
            ...artifact,
            training_decimals: model.feature_schema.decimals,
            validation_summary: validation,
            model_version: model.model_version || artifact.model_version,
        });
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
function predictSoftmax(weights: number[][], x: number[], temperature = 1) {
    return softmax(weights.map(row => (row[0] + x.reduce((sum, value, i) => sum + value * row[i + 1], 0)) / temperature));
}
function predictBinary(weights: number[], x: number[], temperature = 1) {
    return sigmoid((weights[0] + x.reduce((sum, value, i) => sum + value * weights[i + 1], 0)) / temperature);
}
export function predictWithAI(symbol: string, botId: AIBotId, quotes: number[], decimals: number): AIPrediction | null {
    const artifact = VALIDATED_MODELS.get(symbol + ':' + botId);
    const cleanQuotes = Array.isArray(quotes) ? quotes.slice(-5000) : [];
    // Never compress the stream by silently dropping malformed ticks: that would
    // make non-adjacent observations appear to be consecutive one-tick samples.
    if (!artifact || artifact.training_decimals !== decimals || cleanQuotes.length < LOOKBACK + HORIZON + 2 ||
        cleanQuotes.some(value => !Number.isFinite(value) || value <= 0)) return null;
    const rawFeatures = features(cleanQuotes, cleanQuotes.length - 1, decimals);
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
