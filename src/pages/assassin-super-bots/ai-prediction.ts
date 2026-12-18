/**
 * Walk-forward, supervised time-series predictor for Deriv tick streams.
 *
 * This is a small online-deployable ML baseline, not a guaranteed edge.
 * It trains on earlier observations and evaluates on a later holdout segment.
 * Signals are returned only when the holdout beats a conservative baseline.
 */
export type AIBotId = 'over-under' | 'even-odd' | 'matches-differs' | 'rise-fall';
export type AIPrediction = {
    type: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD' | 'DIGITMATCH' | 'DIGITDIFF' | 'CALL' | 'PUT';
    barrier?: string;
    score: number;
    detail: string;
    validationAccuracy: number;
    validationBrier: number;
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
const HORIZON = 5;
const STRIDE = 5;
const MIN_SAMPLES = 400;
type CachedModel = { model: Model; trainedLength: number; lastQuote: number; manual?: boolean };
const CACHE = new Map<string, CachedModel>();
const MODEL_STORAGE_PREFIX = 'mrta.super-ai-model.v1:';

function loadManualModel(symbol: string): CachedModel | null {
    try {
        if (typeof localStorage === 'undefined') return null;
        const parsed = JSON.parse(localStorage.getItem(MODEL_STORAGE_PREFIX + symbol) || 'null');
        const model = parsed?.model as Model | undefined;
        if (!parsed?.manual || !model || !Array.isArray(model.digitWeights) || !Array.isArray(model.directionWeights) ||
            !Number.isFinite(model.digitAccuracy) || !Number.isFinite(model.directionAccuracy) ||
            !Number.isFinite(model.digitBrier) || !Number.isFinite(model.directionBrier)) return null;
        return { model, trainedLength: Number(parsed.trainedLength) || model.sampleCount, lastQuote: Number(parsed.lastQuote) || 0, manual: true };
    } catch { return null; }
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
    const digitHistory = window.slice(-6, -1).map(value => getDigit(value, decimals) / 9);
    while (digitHistory.length < 5) digitHistory.unshift(0);
    const high = Math.max(...window), low = Math.min(...window);
    const range = Math.max(1e-12, high - low);
    return [...result, mean, Math.sqrt(variance), (window[window.length - 1] - low) / range, ...digitHistory, (window[window.length - 1] - window[0]) / scale * 1000];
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
function predictSoftmax(weights: number[][], x: number[]) {
    return softmax(weights.map(row => row[0] + x.reduce((sum, value, i) => sum + value * row[i + 1], 0)));
}
function predictBinary(weights: number[], x: number[]) {
    return sigmoid(weights[0] + x.reduce((sum, value, i) => sum + value * weights[i + 1], 0));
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
    const cached = CACHE.get(symbol) || loadManualModel(symbol);
    if (cached?.manual) { CACHE.set(symbol, cached); return cached.model; }
    // Keep inference cheap on every tick. Retrain on a time cadence rather than
    // a length delta: the 5,000-tick ring buffer stops growing once full.
    const shouldTrain = !cached || Date.now() - cached.model.trainedAt >= 60000;
    if (!shouldTrain && cached) return cached.model;
    const samples = buildSamples(quotes, decimals);
    const model = trainAndValidate(samples);
    if (!model) return null;
    CACHE.set(symbol, { model, trainedLength: quotes.length, lastQuote: quotes[quotes.length - 1], manual: false });
    return model;
}
export function predictWithAI(symbol: string, botId: AIBotId, quotes: number[], decimals: number): AIPrediction | null {
    const model = getModel(symbol, quotes, decimals);
    if (!model) return null;
    const digitValidated = model.digitAccuracy >= 0.13 && model.digitBrier < 0.086;
    const directionValidated = model.directionAccuracy >= 0.55 && model.directionBrier < 0.24;
    const x = features(quotes, quotes.length - 1, decimals);
    const digits = predictSoftmax(model.digitWeights, x);
    const up = predictBinary(model.directionWeights, x);
    let type: AIPrediction['type'] | null = null;
    let barrier: string | undefined;
    let confidence = 0;
    if (botId === 'rise-fall') {
        if (!directionValidated) return null;
        confidence = Math.max(up, 1 - up);
        if (up >= 0.62) type = 'CALL';
        else if (up <= 0.38) type = 'PUT';
    } else {
        if (!digitValidated) return null;
        if (botId === 'over-under') {
            const high = digits.slice(5).reduce((a, b) => a + b, 0);
            const low = 1 - high;
            confidence = Math.max(high, low);
            if (high >= 0.65) { type = 'DIGITOVER'; barrier = '4'; }
            else if (low >= 0.65) { type = 'DIGITUNDER'; barrier = '5'; }
        } else if (botId === 'even-odd') {
            const even = digits.filter((_, digit) => digit % 2 === 0).reduce((a, b) => a + b, 0);
            const odd = 1 - even;
            confidence = Math.max(even, odd);
            if (even >= 0.65) type = 'DIGITEVEN';
            else if (odd >= 0.65) type = 'DIGITODD';
        } else {
            const mostLikely = digits.indexOf(Math.max(...digits));
            const probability = digits[mostLikely];
            if (probability >= 0.22) { type = 'DIGITMATCH'; barrier = String(mostLikely); confidence = probability; }
            else if (probability <= 0.065) { type = 'DIGITDIFF'; barrier = String(mostLikely); confidence = 1 - probability; }
        }
    }
    if (!type) return null;
    const score = Math.round(confidence * 100);
    return {
        type, barrier, score,
        validationAccuracy: botId === 'rise-fall' ? model.directionAccuracy : model.digitAccuracy,
        validationBrier: botId === 'rise-fall' ? model.directionBrier : model.digitBrier,
        detail: `Supervised tick-sequence model · ${model.sampleCount} chronological samples · holdout accuracy ${(100 * (botId === 'rise-fall' ? model.directionAccuracy : model.digitAccuracy)).toFixed(1)}% · holdout Brier ${(botId === 'rise-fall' ? model.directionBrier : model.digitBrier).toFixed(4)} · estimated class confidence ${score}%`,
    };
}


/** Train and persist the shared per-market model from a user-supplied historical tick dataset. */
export function trainSuperAIFromQuotes(symbol: string, quotes: number[], decimals: number) {
    const clean = quotes.filter(value => Number.isFinite(value) && value > 0);
    if (clean.length < 2050) throw new Error('At least 2,050 valid historical quotes are required to train and validate this market model.');
    const model = trainAndValidate(buildSamples(clean, decimals));
    if (!model) throw new Error('The dataset did not produce enough independent training and holdout samples.');
    const digitValid = model.digitAccuracy >= 0.13 && model.digitBrier < 0.086;
    const directionValid = model.directionAccuracy >= 0.55 && model.directionBrier < 0.24;
    if (!digitValid || !directionValid) {
        throw new Error('Model rejected by holdout validation. Digit accuracy/Brier: ' + (model.digitAccuracy * 100).toFixed(1) + '% / ' + model.digitBrier.toFixed(4) + '; direction accuracy/Brier: ' + (model.directionAccuracy * 100).toFixed(1) + '% / ' + model.directionBrier.toFixed(4) + '. Improve the dataset rather than lowering the validation gates.');
    }
    const cached: CachedModel = { model, trainedLength: clean.length, lastQuote: clean[clean.length - 1], manual: true };
    CACHE.set(symbol, cached);
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(MODEL_STORAGE_PREFIX + symbol, JSON.stringify(cached));
    } catch {
        throw new Error('The model trained successfully but could not be saved in this browser. Check available local storage.');
    }
    return {
        symbol, quoteCount: clean.length, sampleCount: model.sampleCount,
        digitAccuracy: model.digitAccuracy, digitBrier: model.digitBrier,
        directionAccuracy: model.directionAccuracy, directionBrier: model.directionBrier,
        trainedAt: model.trainedAt,
    };
}

export function resetSuperAIModel(symbol: string) {
    CACHE.delete(symbol);
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem(MODEL_STORAGE_PREFIX + symbol); } catch { /* browser storage may be unavailable */ }
}
