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
        const runs = recent.slice(1).filter((digit, index) => digit % 2 === recent[index] % 2).length;
        contractType = recentEven > recentOdd ? 'DIGITEVEN' : recentOdd > recentEven ? 'DIGITODD' : null;
        frequency = Math.max(recentEven, recentOdd) / Math.max(1, recent.length);
        explanation = `Parity sequence: ${runs} same-parity transitions and ${transitions} parity changes in the latest ${recent.length} ticks.`;
    } else if (botId === 'volatility-regime') {
        const flipRate = transitions / Math.max(1, recent.length - 1);
        contractType = recentEven > recentOdd ? 'DIGITEVEN' : recentOdd > recentEven ? 'DIGITODD' : null;
        frequency = Math.max(recentEven, recentOdd) / Math.max(1, recent.length);
        explanation = `Parity regime has a ${(flipRate * 100).toFixed(1)}% recent parity-flip rate; volatility regime is descriptive, not predictive.`;
    } else if (botId === 'range-compression') {
        const window = recent.slice(-20);
        const uniqueParity = new Set(window.map(digit => digit % 2)).size;
        contractType = recentEven > recentOdd ? 'DIGITEVEN' : recentOdd > recentEven ? 'DIGITODD' : null;
        frequency = Math.max(recentEven, recentOdd) / Math.max(1, recent.length);
        explanation = `Parity variety is ${uniqueParity}/2 in the latest 20 ticks; compression does not establish next-digit edge.`;
    } else {
        const lastTwenty = recent.slice(-20);
        const parityRuns = lastTwenty.slice(1).filter((digit, index) => digit % 2 === lastTwenty[index] % 2).length;
        contractType = recentEven > recentOdd ? 'DIGITEVEN' : recentOdd > recentEven ? 'DIGITODD' : null;
        frequency = Math.max(recentEven, recentOdd) / Math.max(1, recent.length);
        explanation = `Stochastic parity-cycle observation: ${parityRuns} same-parity transitions in the latest 20 ticks; last digit parity was ${lastParity ? 'odd' : 'even'}.`;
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
    let selected = candidates[0];
    if (botId === 'mean-reversion') {
        const expected = mean(counts);
        const digit = counts.reduce((best, count, index) => count < counts[best] ? index : best, 0);
        selected = candidates.filter(item => item.barrier === digit || item.barrier === digit + 1).sort((a, b) => b.frequency - a.frequency)[0] || selected;
        return {
            botId, family: 'OVER_UNDER', contractType: selected.type, barrier: String(selected.barrier), status: 'READY',
            sampleSize: window.length, evidenceIndex: clamp(Math.abs(counts[digit] - expected) / Math.max(1, expected) * 30),
            empiricalFrequency: selected.frequency, signalAuthority: false,
            explanation: `Digit ${digit} is the least frequent observed digit (${counts[digit]} hits); selected barrier frequency is historical only.`,
            metrics: { ...Object.fromEntries(counts.map((count, index) => [`digit${index}Count`, count])), selectedBarrier: selected.barrier, selectedFrequency: selected.frequency },
        };
    }
    if (botId === 'support-resistance') {
        selected = candidates.sort((a, b) => b.frequency - a.frequency)[0];
    } else if (botId === 'cci-cycle') {
        const expected = window.length / 10;
        const digit = counts.reduce((best, count, index) => Math.abs(count - expected) > Math.abs(counts[best] - expected) ? index : best, 0);
        selected = candidates.filter(item => item.barrier === digit || item.barrier === digit + 1).sort((a, b) => b.frequency - a.frequency)[0] || selected;
    } else {
        const recent = window.slice(-100);
        const earlier = window.slice(-200, -100);
        const recentMean = mean(recent);
        const earlierMean = mean(earlier);
        selected = candidates.filter(item => item.barrier >= 4 && item.barrier <= 6).sort((a, b) => {
            const af = a.type === 'DIGITOVER' ? recent.filter(d => d > a.barrier).length / Math.max(1, recent.length) : recent.filter(d => d < a.barrier).length / Math.max(1, recent.length);
            const bf = b.type === 'DIGITOVER' ? recent.filter(d => d > b.barrier).length / Math.max(1, recent.length) : recent.filter(d => d < b.barrier).length / Math.max(1, recent.length);
            return Math.abs(bf - .5) - Math.abs(af - .5);
        })[0] || selected;
        void recentMean; void earlierMean;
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
    const target = botId === 'macd-momentum'
        ? counts.reduce((best, count, index) => count > counts[best] ? index : best, 0)
        : botId === 'swing-structure'
            ? counts.reduce((best, count, index) => count < counts[best] ? index : best, 0)
            : counts.reduce((best, count, index) => Math.abs(count - mean(counts)) > Math.abs(counts[best] - mean(counts)) ? index : best, 0);
    const matchFrequency = counts[target] / Math.max(1, window.length);
    const contractType: IndependentContractType = matchFrequency >= .5 ? 'DIGITMATCH' : 'DIGITDIFF';
    const contractFrequency = contractType === 'DIGITMATCH' ? matchFrequency : 1 - matchFrequency;
    return {
        botId, family: 'MATCHES_DIFFERS', contractType,
        barrier: String(target), status: 'READY', sampleSize: window.length,
        evidenceIndex: clamp(Math.abs(contractFrequency - .5) * 100),
        empiricalFrequency: contractFrequency, signalAuthority: false,
        explanation: `Target digit ${target} appeared ${counts[target]} times (${(matchFrequency * 100).toFixed(1)}%) in the last ${window.length} ticks; the selected ${contractType === 'DIGITMATCH' ? 'MATCH' : 'DIFFERS'} event had ${(contractFrequency * 100).toFixed(1)}% historical frequency. This is not a next-tick probability.`,
        metrics: { targetDigit: target, targetCount: counts[target], targetFrequency: matchFrequency, expectedUniformCount: window.length / 10, digitEntropy: -counts.reduce((sum, count) => { const p = count / Math.max(1, window.length); return sum + (p > 0 ? p * Math.log2(p) : 0); }, 0) },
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
    const changes = quotes.slice(-100).slice(1).map((value, index) => value - quotes.slice(-100)[index]);
    const up = changes.filter(value => value > 0).length / Math.max(1, changes.length);
    const down = changes.filter(value => value < 0).length / Math.max(1, changes.length);
    const contractType: IndependentContractType | null = up > down ? 'CALL' : down > up ? 'PUT' : null;
    return {
        botId, family: 'RISE_FALL', contractType, status: 'READY', sampleSize: changes.length,
        evidenceIndex: clamp(Math.abs(up - down) * 100), empiricalFrequency: Math.max(up, down),
        signalAuthority: false,
        explanation: `Directional tick share: ${(up * 100).toFixed(1)}% up and ${(down * 100).toFixed(1)}% down over the latest ${changes.length} changes. This descriptive statistic is not a calibrated next-tick forecast.`,
        metrics: { upMoveShare: up, downMoveShare: down, flatMoveShare: 1 - up - down },
    };
}

/** A final invariant used by UI and future routing code; it never approves execution. */
export function isAssessmentContractFamilyValid(assessment: IndependentContractAssessment): boolean {
    const assignment = getIndependentBotContractAssignment(assessment.botId);
    return assessment.family === assignment.family
        && (assessment.contractType === null || assignment.allowedContractTypes.includes(assessment.contractType));
}
