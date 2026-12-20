/**
 * AI Prediction Engine analysis layer.
 *
 * Clean-room implementation of common adaptive-statistics concepts:
 * rolling Welford variance, exponentially weighted moments, two-sided CUSUM,
 * and volatility-compression detection. This module is advisory only and
 * deliberately does not produce a trade instruction or execution permission.
 */
import { analyzeDerivTicks, type TechnicalAnalysis } from '@/services/technical-prediction-engine';

export type VolatilityRegime = 'QUIET' | 'NORMAL' | 'EXPANDING' | 'SHIFTING' | 'UNKNOWN';

export interface AdaptiveMarketAnalysis {
    regime: VolatilityRegime;
    latestAbsoluteMove: number | null;
    rollingMeanMove: number | null;
    rollingStdDevMove: number | null;
    ewmaMeanMove: number | null;
    ewmaStdDevMove: number | null;
    adaptiveThreshold: number | null;
    thresholdBreaches: number;
    cusumUp: boolean;
    cusumDown: boolean;
    squeeze: boolean;
    observations: number;
}

export interface AIPredictionAnalysis {
    symbol: string;
    status: TechnicalAnalysis['status'] | 'ADAPTIVE_WARMUP' | 'REGIME_CONFLICT';
    direction: TechnicalAnalysis['direction'];
    technical: TechnicalAnalysis;
    adaptive: AdaptiveMarketAnalysis;
    agreement: 'ALIGNED' | 'NOT_ALIGNED' | 'UNAVAILABLE';
    advisoryScore: number;
    eligibleForExecution: false;
    reasons: string[];
    calculatedAt: number;
}

/** Stable single-pass Welford moments for a bounded rolling sample. */
function welford(values: number[]): { mean: number; stdDev: number } {
    let count = 0;
    let average = 0;
    let sumSquares = 0;
    for (const value of values) {
        count += 1;
        const delta = value - average;
        average += delta / count;
        sumSquares += delta * (value - average);
    }
    return { mean: average, stdDev: count > 1 ? Math.sqrt(Math.max(0, sumSquares / count)) : 0 };
}

function adaptiveStats(quotes: number[]): AdaptiveMarketAnalysis {
    const deltas = quotes.slice(1).map((quote, index) => Math.abs(quote - quotes[index]));
    if (deltas.length < 60) {
        return {
            regime: 'UNKNOWN', latestAbsoluteMove: deltas.length ? deltas[deltas.length - 1] : null,
            rollingMeanMove: null, rollingStdDevMove: null,
            ewmaMeanMove: null, ewmaStdDevMove: null, adaptiveThreshold: null,
            thresholdBreaches: 0, cusumUp: false, cusumDown: false,
            squeeze: false, observations: deltas.length,
        };
    }

    const recent = deltas.slice(-100);
    const rolling = welford(recent);
    const alpha = 2 / 21;
    let ewmaMean = deltas[0];
    let ewmaVariance = 0;
    for (let i = 1; i < deltas.length; i += 1) {
        const diff = deltas[i] - ewmaMean;
        ewmaMean += alpha * diff;
        ewmaVariance = (1 - alpha) * (ewmaVariance + alpha * diff * diff);
    }
    const ewmaStd = Math.sqrt(Math.max(0, ewmaVariance));
    const floor = Math.max(Number.EPSILON, rolling.mean * 0.001, ewmaMean * 0.001);
    const rollingStd = Math.max(rolling.stdDev, floor);
    const effectiveEwmaStd = Math.max(ewmaStd, floor);
    const threshold = Math.min(
        rolling.mean + 1.5 * rollingStd,
        ewmaMean + 1.5 * effectiveEwmaStd,
    );

    // Two-sided CUSUM on absolute movement detects persistent changes in
    // activity level; it is not a directional price forecast.
    let high = 0;
    let low = 0;
    let cusumUp = false;
    let cusumDown = false;
    const allowance = 0.5 * effectiveEwmaStd;
    const decision = 4 * effectiveEwmaStd;
    for (const move of deltas.slice(-100)) {
        high = Math.max(0, high + move - ewmaMean - allowance);
        low = Math.max(0, low + ewmaMean - move - allowance);
        if (high > decision) { cusumUp = true; high = 0; }
        if (low > decision) { cusumDown = true; low = 0; }
    }

    const bandwidths: number[] = [];
    for (let end = Math.max(20, deltas.length - 50); end <= deltas.length; end += 1) {
        const window = deltas.slice(end - 20, end);
        if (window.length === 20) {
            const stats = welford(window);
            bandwidths.push(stats.stdDev / Math.max(stats.mean, Number.EPSILON));
        }
    }
    const currentBandwidth = bandwidths.length ? bandwidths[bandwidths.length - 1] : Infinity;
    const priorBandwidths = bandwidths.slice(0, -1);
    const squeeze = priorBandwidths.length >= 10
        && currentBandwidth <= Math.min(...priorBandwidths) * 1.2;
    const latest = deltas.length ? deltas[deltas.length - 1] : 0;
    const breaches = deltas.slice(-20).filter(move => move > threshold).length;
    const shifting = cusumUp || cusumDown;
    const expanding = latest > threshold || breaches >= 3;
    const quiet = squeeze && !expanding && !shifting;

    return {
        regime: shifting ? 'SHIFTING' : expanding ? 'EXPANDING' : quiet ? 'QUIET' : 'NORMAL',
        latestAbsoluteMove: latest,
        rollingMeanMove: rolling.mean,
        rollingStdDevMove: rolling.stdDev,
        ewmaMeanMove: ewmaMean,
        ewmaStdDevMove: ewmaStd,
        adaptiveThreshold: threshold,
        thresholdBreaches: breaches,
        cusumUp,
        cusumDown,
        squeeze,
        observations: deltas.length,
    };
}

/**
 * Combines the existing indicator vote with adaptive volatility context.
 * A volatility expansion or CUSUM event never creates a direction by itself.
 */
export function analyzeAIMarket(
    symbol: string,
    input: number[],
    updatedAt = Date.now(),
): AIPredictionAnalysis {
    const quotes = input.filter(value => Number.isFinite(value) && value > 0).slice(-5000);
    const technical = analyzeDerivTicks(symbol, quotes, updatedAt);
    const adaptive = adaptiveStats(quotes);
    const reasons = [...technical.reasons];

    let status: AIPredictionAnalysis['status'] = technical.status;
    let direction = technical.direction;
    let agreement: AIPredictionAnalysis['agreement'] = 'UNAVAILABLE';
    let advisoryScore = technical.score;

    if (technical.status === 'READY' && adaptive.regime === 'UNKNOWN') {
        status = 'ADAPTIVE_WARMUP';
        direction = 'NEUTRAL';
        advisoryScore = 0;
        reasons.push('Adaptive regime layer is still warming up; no combined direction is issued.');
    } else if (technical.status === 'READY') {
        // The regime layer measures movement intensity, not up/down direction.
        // Require directional technical consensus to remain intact and flag
        // conflicting CUSUM events as a hold condition.
        const cusumConflict = adaptive.cusumUp && adaptive.cusumDown;
        agreement = cusumConflict ? 'NOT_ALIGNED' : 'ALIGNED';
        if (cusumConflict) {
            status = 'REGIME_CONFLICT';
            direction = 'NEUTRAL';
            advisoryScore = 0;
            reasons.push('Both-sided activity shift detected; directional context is unstable.');
        } else {
            reasons.push(`Adaptive volatility regime: ${adaptive.regime}.`);
            reasons.push(`Adaptive threshold breaches in last 20 moves: ${adaptive.thresholdBreaches}.`);
            reasons.push('Adaptive regime confirms market activity only; it does not prove direction or profitability.');
        }
    }

    return {
        symbol, status, direction, technical, adaptive, agreement,
        advisoryScore, eligibleForExecution: false, reasons, calculatedAt: Date.now(),
    };
}


export type AIBotFamily = 'rise-fall' | 'over-under' | 'even-odd' | 'matches-differs';
export type AIModelCandidate = {
    type: string;
    barrier?: string;
    score: number;
    detail: string;
    validationAccuracy: number;
    validationBrier: number;
    predictedClass?: number;
    probabilities?: number[];
    modelVersion?: string;
};
export type AISignalDecision = {
    status: 'SIGNAL' | 'HOLD' | 'WAITING';
    prediction: AIModelCandidate | null;
    /** Non-executable technical watch candidate; never consumed by bot execution. */
    advisory?: AIModelCandidate | null;
    analysis: AIPredictionAnalysis | null;
    reason: string;
};

/** The sole signal-authority gate used by every automated bot and scanner. */
export function evaluateAISignal(
    analysis: AIPredictionAnalysis | null,
    prediction: AIModelCandidate | null,
    family: AIBotFamily,
): AISignalDecision {
    if (!analysis) {
        return { status: 'WAITING', prediction: null, analysis: null, reason: 'Waiting for the shared Deriv live-tick stream.' };
    }
    if (analysis.status === 'INSUFFICIENT_DATA' || analysis.status === 'STALE' || analysis.status === 'ADAPTIVE_WARMUP') {
        const lastReason = analysis.reasons[analysis.reasons.length - 1];
        return { status: 'WAITING', prediction: null, analysis, reason: lastReason || 'AI Prediction Engine is warming up with fresh market data.' };
    }
    if (analysis.status !== 'READY' || analysis.technical.status !== 'READY') {
        const lastReason = analysis.reasons[analysis.reasons.length - 1];
        return { status: 'HOLD', prediction: null, analysis, reason: lastReason || 'AI Prediction Engine analysis is not aligned; holding.' };
    }
    if (analysis.adaptive.regime === 'SHIFTING' || analysis.agreement !== 'ALIGNED') {
        return { status: 'HOLD', prediction: null, analysis, reason: 'Adaptive regime shift detected. AI Prediction Engine is holding until market conditions stabilize.' };
    }
    if (!prediction) {
        const advisory = family === 'rise-fall'
            && analysis.technical.status === 'READY'
            && analysis.direction !== 'NEUTRAL'
            ? {
                type: analysis.direction === 'BULLISH' ? 'CALL' : 'PUT',
                score: analysis.advisoryScore,
                detail: 'WATCH ONLY · Technical consensus ' + analysis.direction
                    + ' · adaptive regime ' + analysis.adaptive.regime
                    + ' · no approved supervised model is available; this candidate cannot authorize execution.',
                validationAccuracy: 0,
                validationBrier: 1,
            }
            : null;
        return {
            status: 'HOLD', prediction: null, advisory, analysis,
            reason: 'No approved, validated model currently produces a qualified prediction for this market and contract family.',
        };
    }
    if (family === 'rise-fall') {
        const aligned = (prediction.type === 'CALL' && analysis.direction === 'BULLISH')
            || (prediction.type === 'PUT' && analysis.direction === 'BEARISH');
        if (!aligned) {
            return { status: 'HOLD', prediction: null, analysis, reason: 'The supervised model and technical direction disagree. AI Prediction Engine is withholding the signal.' };
        }
    }
    const score = Math.min(prediction.score, analysis.advisoryScore);
    return {
        status: 'SIGNAL',
        prediction: {
            ...prediction,
            score,
            detail: prediction.detail + ' · AI regime ' + analysis.adaptive.regime
                + ' · technical direction ' + analysis.direction
                + ' · combined advisory ceiling ' + score + '/100',
        },
        analysis,
        reason: 'Approved model, live technical analysis and adaptive regime checks are aligned.',
    };
}

/** Temporary compatibility exports; all signal authority now lives in this module. */
export type HybridPredictionAnalysis = AIPredictionAnalysis;
export type HybridBotFamily = AIBotFamily;
export type HybridModelPrediction = AIModelCandidate;
export type HybridSignalDecision = AISignalDecision;
export const analyzeHybridMarket = analyzeAIMarket;
export const evaluateHybridSignal = evaluateAISignal;
