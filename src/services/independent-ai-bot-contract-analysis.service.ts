/**
 * Contract-specific feature extraction for the 15 independent specialists.
 *
 * This layer produces family-correct descriptive assessments. Empirical
 * frequencies are not calibrated probabilities and deliberately carry no
 * authority to purchase contracts. Promotion to execution requires a separate
 * chronological out-of-sample validation and calibration gate.
 */
import type { IndependentBotId } from '@/services/independent-ai-bots.service';
import {
    getIndependentBotContractAssignment,
    type IndependentContractFamily,
    type IndependentContractType,
} from '@/services/independent-ai-bot-contract-assignments.service';

export type IndependentContractAssessment = {
    botId: IndependentBotId;
    family: IndependentContractFamily;
    contractType: IndependentContractType | null;
    barrier?: string;
    status: 'READY' | 'WARMING_UP' | 'NO_DATA';
    sampleSize: number;
    evidenceIndex: number | null;
    empiricalFrequency: number | null;
    signalAuthority: false;
    explanation: string;
    metrics: Record<string, number | null>;
};

const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value));

/** Extract the final displayed decimal digit using the market's pip precision. */
export function extractDerivLastDigits(quotes: number[], pipSize: number): number[] {
    const decimals = Math.max(0, Math.min(10, Math.floor(Number(pipSize) || 0)));
    const scale = 10 ** decimals;
    return quotes
        .filter(value => Number.isFinite(value) && value > 0)
        .map(value => Math.abs(Math.round(value * scale)) % 10);
}

function parityAssessment(botId: IndependentBotId, digits: number[]): IndependentContractAssessment {
    const even = digits.filter(digit => digit % 2 === 0).length;
    const odd = digits.length - even;
    const recent = digits.slice(-40);
    const recentEven = recent.filter(digit => digit % 2 === 0).length;
    const recentOdd = recent.length - recentEven;
    const lastParity = digits[digits.length - 1] % 2;
    const transitions = recent.slice(1).filter((digit, index) => digit % 2 !== recent[index] % 2).length;
    let contractType: IndependentContractType | null = null;
    let frequency = 0;
    let explanation = '';

    if (botId === 'tick-sequence') {
        let runLength = 1;
        for (let index = recent.length - 2; index >= 0 && recent[index] % 2 === lastParity; index--) runLength++;
        contractType = runLength >= 3 ? (lastParity ? 'DIGITODD' : 'DIGITEVEN') : null;
        frequency = runLength / Math.max(1, recent.length);
        explanation = `Parity run continuation candidate: current parity run is ${runLength} ticks; short runs remain unclassified.`;
    } else if (botId === 'volatility-regime') {
        const flipRate = transitions / Math.max(1, recent.length - 1);
        const stable = flipRate < 0.4;
        contractType = stable ? (recentEven > recentOdd ? 'DIGITEVEN' : recentOdd > recentEven ? 'DIGITODD' : null) : null;
        frequency = Math.max(recentEven, recentOdd) / Math.max(1, recent.length);
        explanation = `Parity regime flip rate is ${(flipRate * 100).toFixed(1)}%; candidate withheld when parity is rapidly alternating.`;
    } else if (botId === 'range-compression') {
        const window = recent.slice(-20);
        const uniqueParity = new Set(window.map(digit => digit % 2)).size;
        const windowEven = window.filter(digit => digit % 2 === 0).length;
        const windowOdd = window.length - windowEven;
        contractType = uniqueParity === 1 ? (windowEven ? 'DIGITEVEN' : 'DIGITODD') : null;
        frequency = Math.max(windowEven, windowOdd) / Math.max(1, window.length);
        explanation = `Latest 20 ticks contain ${uniqueParity}/2 parity classes; candidate withheld unless the window is parity-compressed.`;
    } else {
        const lastTwenty = recent.slice(-20);
        const parityRuns = lastTwenty.slice(1).filter((digit, index) => digit % 2 === lastTwenty[index] % 2).length;
        const flipRatio = (lastTwenty.length - 1 - parityRuns) / Math.max(1, lastTwenty.length - 1);
        contractType = flipRatio >= 0.6 ? (lastParity ? 'DIGITODD' : 'DIGITEVEN') : null;
        frequency = Math.max(recentEven, recentOdd) / Math.max(1, recent.length);
        explanation = `Stochastic parity-cycle candidate requires alternating parity transitions (observed ${(flipRatio * 100).toFixed(1)}%); last parity was ${lastParity ? 'odd' : 'even'}.`;
    }
    return {
        botId, family: 'EVEN_ODD', contractType, status: 'READY', sampleSize: digits.length,
        evidenceIndex: clamp(Math.abs(recentEven - recentOdd) / Math.max(1, recent.length) * 100),
        empiricalFrequency: frequency, signalAuthority: false, explanation,
        metrics: { evenCount: even, oddCount: odd, recentEven: recentEven, recentOdd, parityTransitions: transitions, lastParity },
    };
}

function overUnderAssessment(botId: IndependentBotId, digits: number[]): IndependentContractAssessment {
    const window = digits.slice(-1000);
    const counts = Array.from({ length: 10 }, (_, digit) => window.filter(value => value === digit).length);
    // Deriv's valid barrier domains differ by contract: OVER accepts 0–8,
    // while UNDER accepts 1–9. Keep candidates inside the API's contract rules.
    const candidates = [
        ...Array.from({ length: 9 }, (_, barrier) => ({
            type: 'DIGITOVER' as const,
            barrier,
            frequency: window.filter(digit => digit > barrier).length / Math.max(1, window.length),
        })),
        ...Array.from({ length: 9 }, (_, index) => {
            const barrier = index + 1;
            return {
                type: 'DIGITUNDER' as const,
                barrier,
                frequency: window.filter(digit => digit < barrier).length / Math.max(1, window.length),
            };
        }),
    ];
    let selected: (typeof candidates)[number] = candidates[0];
    const recent = window.slice(-100);
    const baseline = window.slice(-1000, -100);
    const recentMean = mean(recent);
    const baselineMean = mean(baseline);
    if (botId === 'mean-reversion') {
        const deviation = recentMean - baselineMean;
        const threshold = 0.6;
        if (deviation > threshold) {
            selected = { type: 'DIGITUNDER', barrier: 6, frequency: recent.filter(digit => digit < 6).length / Math.max(1, recent.length) };
        } else if (deviation < -threshold) {
            selected = { type: 'DIGITOVER', barrier: 3, frequency: recent.filter(digit => digit > 3).length / Math.max(1, recent.length) };
        }
        const ready = Math.abs(deviation) >= threshold;
        return {
            botId, family: 'OVER_UNDER', contractType: ready ? selected.type : null,
            barrier: ready ? String(selected.barrier) : undefined, status: 'READY',
            sampleSize: window.length, evidenceIndex: clamp(Math.abs(deviation) * 20),
            empiricalFrequency: ready ? selected.frequency : null, signalAuthority: false,
            explanation: ready
                ? `Recent mean digit level deviates from the preceding baseline by ${deviation.toFixed(2)}; a mean-reversion candidate is nominated for observation only.`
                : `Recent mean digit deviation is ${deviation.toFixed(2)}, below the ${threshold.toFixed(2)} mean-reversion threshold; no candidate emitted.`,
            metrics: { recentDigitMean: recentMean, baselineDigitMean: baselineMean, meanDeviation: deviation, meanReversionThreshold: threshold, selectedBarrier: ready ? selected.barrier : null, selectedFrequency: ready ? selected.frequency : null },
        };
    }
    if (botId === 'support-resistance') {
        const recentRates = candidates.map(item => item.type === 'DIGITOVER'
            ? recent.filter(digit => digit > item.barrier).length / Math.max(1, recent.length)
            : recent.filter(digit => digit < item.barrier).length / Math.max(1, recent.length));
        const baselineRates = candidates.map(item => item.type === 'DIGITOVER'
            ? baseline.filter(digit => digit > item.barrier).length / Math.max(1, baseline.length)
            : baseline.filter(digit => digit < item.barrier).length / Math.max(1, baseline.length));
        const changes = recentRates.map((rate, index) => rate - baselineRates[index]);
        const bestIndex = changes.reduce((best, value, index) => Math.abs(value) > Math.abs(changes[best]) ? index : best, 0);
        const threshold = 0.12;
        selected = candidates[bestIndex];
        const change = changes[bestIndex];
        const ready = Math.abs(change) >= threshold;
        return {
            botId, family: 'OVER_UNDER', contractType: ready ? selected.type : null,
            barrier: ready ? String(selected.barrier) : undefined, status: 'READY',
            sampleSize: window.length, evidenceIndex: clamp(Math.abs(change) * 200),
            empiricalFrequency: ready ? recentRates[bestIndex] : null, signalAuthority: false,
            explanation: ready
                ? `Barrier ${selected.barrier} event frequency changed by ${(change * 100).toFixed(1)} percentage points versus baseline; this is a structural observation, not a forecast.`
                : `No barrier showed the required ${(threshold * 100).toFixed(0)}-point recent-versus-baseline change; no candidate emitted.`,
            metrics: { selectedBarrier: ready ? selected.barrier : null, recentEventFrequency: recentRates[bestIndex], baselineEventFrequency: baselineRates[bestIndex], eventFrequencyShift: change, shiftThreshold: threshold },
        };
    } else if (botId === 'cci-cycle') {
        const deviation = recentMean - 4.5;
        const threshold = 1.0;
        const ready = Math.abs(deviation) >= threshold;
        selected = deviation > 0
            ? { type: 'DIGITUNDER', barrier: 6, frequency: recent.filter(digit => digit < 6).length / Math.max(1, recent.length) }
            : { type: 'DIGITOVER', barrier: 3, frequency: recent.filter(digit => digit > 3).length / Math.max(1, recent.length) };
        return {
            botId, family: 'OVER_UNDER', contractType: ready ? selected.type : null,
            barrier: ready ? String(selected.barrier) : undefined, status: 'READY',
            sampleSize: window.length, evidenceIndex: clamp(Math.abs(deviation) * 15),
            empiricalFrequency: ready ? selected.frequency : null, signalAuthority: false,
            explanation: ready
                ? `Recent digit oscillator proxy is ${deviation.toFixed(2)} from its neutral midpoint; cycle candidate is observation-only.`
                : `Recent digit oscillator proxy is ${deviation.toFixed(2)}, inside the neutral band; no candidate emitted.`,
            metrics: { recentDigitMean: recentMean, neutralDigitMean: 4.5, oscillatorDeviation: deviation, oscillatorThreshold: threshold, selectedBarrier: ready ? selected.barrier : null },
        };
    } else {
        // Acceleration specialist: compare the change in mean last digit across
        // consecutive windows, rather than selecting a barrier from the full
        // sample. A flat/weak change produces no candidate.
        const recent = window.slice(-100);
        const earlier = window.slice(-200, -100);
        const recentMean = mean(recent);
        const earlierMean = mean(earlier);
        const acceleration = recentMean - earlierMean;
        const threshold = 0.35;
        if (Math.abs(acceleration) >= threshold) {
            const barrier = 4;
            selected = acceleration > 0
                ? { type: 'DIGITOVER', barrier, frequency: recent.filter(digit => digit > barrier).length / Math.max(1, recent.length) }
                : { type: 'DIGITUNDER', barrier: barrier + 1, frequency: recent.filter(digit => digit < barrier + 1).length / Math.max(1, recent.length) };
        } else {
            selected = { ...selected, frequency: 0.5 };
        }
        return {
            botId, family: 'OVER_UNDER', contractType: Math.abs(acceleration) >= threshold ? selected.type : null,
            barrier: Math.abs(acceleration) >= threshold ? String(selected.barrier) : undefined,
            status: 'READY', sampleSize: window.length,
            evidenceIndex: clamp(Math.abs(acceleration) * 10),
            empiricalFrequency: Math.abs(acceleration) >= threshold ? selected.frequency : null,
            signalAuthority: false,
            explanation: Math.abs(acceleration) >= threshold
                ? `Mean last-digit level shifted by ${acceleration.toFixed(2)} between consecutive 100-tick windows; this nominates a directional barrier for observation only.`
                : `Mean last-digit shift was ${acceleration.toFixed(2)}, below the ${threshold.toFixed(2)} observation threshold; no candidate emitted.`,
            metrics: { recentDigitMean: recentMean, priorDigitMean: earlierMean, digitMeanAcceleration: acceleration, accelerationThreshold: threshold, selectedBarrier: Math.abs(acceleration) >= threshold ? selected.barrier : null },
        };
    }
    return {
        botId, family: 'OVER_UNDER', contractType: selected.type, barrier: String(selected.barrier), status: 'READY',
        sampleSize: window.length, evidenceIndex: clamp(Math.abs(selected.frequency - .5) * 100),
        empiricalFrequency: selected.frequency, signalAuthority: false,
        explanation: `Barrier ${selected.barrier} has ${(selected.frequency * 100).toFixed(1)}% historical ${selected.type === 'DIGITOVER' ? 'over' : 'under'} frequency in the sampled ticks. This is not a calibrated forecast.`,
        metrics: { selectedBarrier: selected.barrier, selectedFrequency: selected.frequency, digitEntropy: -counts.reduce((sum, count) => { const p = count / Math.max(1, window.length); return sum + (p > 0 ? p * Math.log2(p) : 0); }, 0), sampleSize: window.length },
    };
}

function matchesDiffersAssessment(botId: IndependentBotId, digits: number[]): IndependentContractAssessment {
    const window = digits.slice(-1000);
    const counts = Array.from({ length: 10 }, (_, digit) => window.filter(value => value === digit).length);
    const recent = window.slice(-100);
    const prior = window.slice(-200, -100);
    const recentCounts = Array.from({ length: 10 }, (_, digit) => recent.filter(value => value === digit).length);
    const priorCounts = Array.from({ length: 10 }, (_, digit) => prior.filter(value => value === digit).length);
    let target = 0;
    let strategyMetric = 0;
    if (botId === 'macd-momentum') {
        // Digit-frequency momentum: choose the digit with the largest positive
        // change in occurrence rate between consecutive 100-tick windows.
        const deltas = recentCounts.map((count, digit) =>
            count / Math.max(1, recent.length) - priorCounts[digit] / Math.max(1, prior.length));
        target = deltas.reduce((best, value, index) => value > deltas[best] ? index : best, 0);
        strategyMetric = deltas[target];
    } else if (botId === 'swing-structure') {
        // Recurrence structure: a repeated terminal digit defines the structure;
        // otherwise use the most recurrent digit in the short swing window.
        const lastDigit = window[window.length - 1];
        let terminalRun = 1;
        for (let index = window.length - 2; index >= 0 && window[index] === lastDigit; index--) terminalRun++;
        target = terminalRun >= 2
            ? lastDigit
            : recentCounts.reduce((best, count, index) => count > recentCounts[best] ? index : best, 0);
        strategyMetric = terminalRun;
    } else {
        // Price-channel proxy: identify the centre digit of the recent channel
        // and measure how often price finishes on that centre digit.
        const sortedRecent = [...recent].sort((a, b) => a - b);
        target = sortedRecent[Math.floor(sortedRecent.length / 2)] ?? 0;
        strategyMetric = (Math.max(...recent) - Math.min(...recent));
    }
    const matchFrequency = counts[target] / Math.max(1, window.length);
    const contractType: IndependentContractType = matchFrequency >= .5 ? 'DIGITMATCH' : 'DIGITDIFF';
    const contractFrequency = contractType === 'DIGITMATCH' ? matchFrequency : 1 - matchFrequency;
    return {
        botId, family: 'MATCHES_DIFFERS', contractType,
        barrier: String(target), status: 'READY', sampleSize: window.length,
        evidenceIndex: clamp(Math.abs(contractFrequency - .5) * 100),
        empiricalFrequency: contractFrequency, signalAuthority: false,
        explanation: `Target digit ${target} appeared ${counts[target]} times (${(matchFrequency * 100).toFixed(1)}%) in the last ${window.length} ticks; the selected ${contractType === 'DIGITMATCH' ? 'MATCH' : 'DIFFERS'} event had ${(contractFrequency * 100).toFixed(1)}% historical frequency. This is not a next-tick probability.`,
        metrics: { targetDigit: target, targetCount: counts[target], targetFrequency: matchFrequency, expectedUniformCount: window.length / 10, strategyMetric, recentTargetCount: recentCounts[target], priorTargetCount: priorCounts[target], digitEntropy: -counts.reduce((sum, count) => { const p = count / Math.max(1, window.length); return sum + (p > 0 ? p * Math.log2(p) : 0); }, 0) },
    };
}

export function analyzeIndependentBotContract(
    botId: IndependentBotId,
    quotes: number[],
    pipSize: number,
): IndependentContractAssessment {
    const assignment = getIndependentBotContractAssignment(botId);
    const digits = extractDerivLastDigits(quotes, pipSize);
    const minimum = assignment.family === 'RISE_FALL' ? 5000 : 500;
    if (!digits.length) return {
        botId, family: assignment.family, contractType: null, status: 'NO_DATA', sampleSize: 0,
        evidenceIndex: null, empiricalFrequency: null, signalAuthority: false,
        explanation: 'Waiting for valid market ticks.', metrics: {},
    };
    if (digits.length < minimum) return {
        botId, family: assignment.family, contractType: null, status: 'WARMING_UP', sampleSize: digits.length,
        evidenceIndex: null, empiricalFrequency: null, signalAuthority: false,
        explanation: `Collecting ${minimum} ticks required for this contract-family assessment.`, metrics: {},
    };
    if (assignment.family === 'EVEN_ODD') return parityAssessment(botId, digits);
    if (assignment.family === 'OVER_UNDER') return overUnderAssessment(botId, digits);
    if (assignment.family === 'MATCHES_DIFFERS') return matchesDiffersAssessment(botId, digits);
    const prices = quotes.filter(value => Number.isFinite(value) && value > 0).slice(-120);
    const changes = prices.slice(1).map((value, index) => value - prices[index]);
    const up = changes.filter(value => value > 0).length / Math.max(1, changes.length);
    const down = changes.filter(value => value < 0).length / Math.max(1, changes.length);
    const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
    const ema = (values: number[], period: number) => {
        const alpha = 2 / (period + 1);
        return values.slice(1).reduce((value, quote) => alpha * quote + (1 - alpha) * value, values[0] || 0);
    };
    const last = prices[prices.length - 1];
    const previous = prices[prices.length - 2];
    let contractType: IndependentContractType | null = null;
    let explanation = '';
    const metrics: Record<string, number | null> = { upMoveShare: up, downMoveShare: down, flatMoveShare: 1 - up - down };

    if (botId === 'trend') {
        const fast = ema(prices.slice(-60), 9), medium = ema(prices.slice(-80), 21), slow = ema(prices.slice(-120), 50);
        const slope = last - prices[Math.max(0, prices.length - 11)];
        contractType = fast > medium && medium > slow && slope > 0 ? 'CALL'
            : fast < medium && medium < slow && slope < 0 ? 'PUT' : null;
        metrics.emaFast = fast; metrics.emaMedium = medium; metrics.emaSlow = slow; metrics.slope10 = slope;
        explanation = 'Trend specialist requires aligned fast/medium/slow EMA structure and a matching 10-tick slope.';
    } else if (botId === 'breakout') {
        const range = prices.slice(-51, -1);
        const high = Math.max(...range), low = Math.min(...range);
        contractType = last > high ? 'CALL' : last < low ? 'PUT' : null;
        metrics.priorRangeHigh = high; metrics.priorRangeLow = low;
        metrics.rangeWidth = high - low; metrics.breakoutDistance = last > high ? last - high : last < low ? low - last : 0;
        explanation = 'Breakout specialist only nominates a direction after the latest quote escapes the preceding 50-tick range.';
    } else if (botId === 'reversal') {
        const recent = changes.slice(-20);
        const pressure = average(recent);
        const tailMove = last - prices[Math.max(0, prices.length - 4)];
        contractType = pressure < 0 && tailMove > 0 ? 'CALL' : pressure > 0 && tailMove < 0 ? 'PUT' : null;
        metrics.priorDirectionalPressure = pressure; metrics.lastThreeTickMove = tailMove;
        explanation = 'Reversal specialist looks for a short counter-move against the preceding 20-tick directional pressure.';
    } else {
        const momentum5 = last - prices[Math.max(0, prices.length - 6)];
        const momentum20 = last - prices[Math.max(0, prices.length - 21)];
        const momentum60 = last - prices[Math.max(0, prices.length - 61)];
        const composite = momentum5 * .5 + momentum20 * .3 + momentum60 * .2;
        contractType = composite > 0 ? 'CALL' : composite < 0 ? 'PUT' : null;
        metrics.momentum5 = momentum5; metrics.momentum20 = momentum20; metrics.momentum60 = momentum60; metrics.compositeMomentum = composite;
        explanation = 'Momentum specialist combines 5-, 20- and 60-tick price changes with short-horizon emphasis.';
    }

    const selectedFrequency = contractType === 'CALL' ? up : contractType === 'PUT' ? down : null;
    return {
        botId, family: 'RISE_FALL', contractType, status: 'READY', sampleSize: changes.length,
        evidenceIndex: contractType ? clamp(Math.abs((selectedFrequency || 0) - .5) * 200) : 0,
        empiricalFrequency: selectedFrequency, signalAuthority: false,
        explanation: explanation + ' Historical directional share is descriptive, not a calibrated next-tick forecast.',
        metrics,
    };
}

/** A final invariant used by UI and future routing code; it never approves execution. */
export function isAssessmentContractFamilyValid(assessment: IndependentContractAssessment): boolean {
    const assignment = getIndependentBotContractAssignment(assessment.botId);
    return assessment.family === assignment.family
        && (assessment.contractType === null || assignment.allowedContractTypes.includes(assessment.contractType));
}
