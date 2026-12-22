/**
 * Contract-specific Deriv market intelligence.
 *
 * Each contract family receives its own analysis pipeline. This layer is
 * descriptive/advisory: it never creates an executable signal or changes
 * model approval thresholds. Approved predictions still come only from the
 * validated family-specific model registry and existing execution gates.
 */
export type ContractFamily = 'rise-fall' | 'over-under' | 'even-odd' | 'matches-differs';
export type ContractAnalysis = {
    symbol: string;
    family: ContractFamily;
    status: 'READY' | 'WARMING_UP' | 'STALE';
    sampleSize: number;
    updatedAt: number;
    metrics: Record<string, number | null>;
    observations: Record<string, number | string | null>;
    findings: string[];
    signalAuthority: false;
};

const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
const variance = (values: number[], avg = mean(values)) => values.length ? mean(values.map(v => (v - avg) ** 2)) : 0;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function ema(values: number[], period: number): number | null {
    if (values.length < period) return null;
    const alpha = 2 / (period + 1);
    let current = mean(values.slice(0, period));
    for (const value of values.slice(period)) current = alpha * value + (1 - alpha) * current;
    return current;
}
function rsi(values: number[], period = 14): number | null {
    if (values.length <= period) return null;
    let gains = 0, losses = 0;
    for (let i = values.length - period; i < values.length; i++) {
        const delta = values[i] - values[i - 1];
        if (delta > 0) gains += delta; else losses -= delta;
    }
    if (losses === 0) return gains === 0 ? 50 : 100;
    return 100 - 100 / (1 + gains / losses);
}
function digitsOf(quotes: number[], decimals: number): number[] {
    return quotes.map(value => {
        const fixed = value.toFixed(clamp(Math.trunc(decimals), 0, 10));
        return Number(fixed.charAt(fixed.length - 1));
    }).filter(Number.isInteger);
}
function entropy(counts: number[], total: number): number {
    if (!total) return 0;
    return -counts.reduce((sum, count) => {
        if (!count) return sum;
        const p = count / total;
        return sum + p * Math.log2(p);
    }, 0);
}
function digitDistribution(digits: number[]) {
    const counts = Array(10).fill(0) as number[];
    digits.forEach(digit => { counts[digit] += 1; });
    const total = digits.length;
    const frequencies = counts.map(count => total ? count / total : 0);
    const expected = total / 10;
    const chiSquare = expected ? counts.reduce((sum, count) => sum + ((count - expected) ** 2) / expected, 0) : 0;
    return { counts, frequencies, entropy: entropy(counts, total), chiSquare, dominantDigit: counts.indexOf(Math.max(...counts)), total };
}
function digitTransitions(digits: number[]) {
    const matrix = Array.from({ length: 10 }, () => Array(10).fill(0) as number[]);
    for (let i = 1; i < digits.length; i++) matrix[digits[i - 1]][digits[i]] += 1;
    const transitions = digits.slice(1).length;
    const repeatCount = digits.slice(1).filter((digit, i) => digit === digits[i]).length;
    return { matrix, transitions, repeatRate: transitions ? repeatCount / transitions : 0 };
}
function conditionalFrequency(row: number[] | undefined, selected: number): { frequency: number | null; count: number } {
    const total = row?.reduce((sum, value) => sum + value, 0) || 0;
    return { frequency: total ? (row?.[selected] || 0) / total : null, count: total };
}
function base(symbol: string, family: ContractFamily, quotes: number[], updatedAt: number, now: number): ContractAnalysis {
    const clean = quotes.filter(value => Number.isFinite(value) && value > 0).slice(-5000);
    const stale = now - updatedAt > 15_000;
    return {
        symbol, family,
        status: stale ? 'STALE' : clean.length < 5000 ? 'WARMING_UP' : 'READY',
        sampleSize: clean.length, updatedAt,
        metrics: {}, observations: {},
        findings: stale ? ['Live Deriv market data is stale; no fresh assessment is available.'] :
            clean.length < 5000 ? ['Collecting 5,000 valid live ticks before analysis.'] : [],
        signalAuthority: false,
    };
}

/** Directional price-action indicators; digit-only indicators are deliberately excluded. */
function riseFall(quotes: number[], result: ContractAnalysis) {
    const fast = ema(quotes, 9), medium = ema(quotes, 21), slow = ema(quotes, 50);
    const rsi14 = rsi(quotes, 14);
    const changes = quotes.slice(1).map((v, i) => v - quotes[i]);
    const absoluteMoves = changes.map(Math.abs);
    const atrProxy = mean(absoluteMoves.slice(-14));
    const recent = quotes.slice(-20), middle = mean(recent);
    const deviation = Math.sqrt(variance(recent, middle));
    const momentum = quotes.length > 10 ? ((quotes[quotes.length - 1] / quotes[quotes.length - 11]) - 1) * 100 : null;
    const directional = changes.slice(-14);
    const positive = directional.filter(v => v > 0).reduce((a, b) => a + b, 0);
    const negative = directional.filter(v => v < 0).reduce((a, b) => a + Math.abs(b), 0);
    const directionalIndex = positive + negative ? Math.abs(positive - negative) / (positive + negative) * 100 : 0;
    const macdFast = ema(quotes, 12), macdSlow = ema(quotes, 26);
    const macd = macdFast !== null && macdSlow !== null ? macdFast - macdSlow : null;
    const direction = fast !== null && medium !== null
        ? fast > medium && (momentum ?? 0) > 0 ? 'BULLISH'
            : fast < medium && (momentum ?? 0) < 0 ? 'BEARISH' : 'MIXED'
        : 'UNAVAILABLE';
    Object.assign(result.metrics, {
        ema9: fast, ema21: medium, ema50: slow, rsi14, macd,
        bollingerUpper: middle + 2 * deviation, bollingerMiddle: middle, bollingerLower: middle - 2 * deviation,
        atrProxy14: atrProxy, momentumPct: momentum, directionalStrengthProxy: directionalIndex,
    });
    result.observations.directionalBias = direction;
    result.findings.push(
        'Price-action indicators use Deriv tick quotes; ATR and directional-strength values are tick-based proxies, not candle OHLC ATR/ADX.',
        `EMA alignment: ${fast !== null && medium !== null ? (fast > medium ? '9 above 21' : fast < medium ? '9 below 21' : 'flat') : 'warming up'}.`,
        `RSI(14): ${rsi14 === null ? 'unavailable' : rsi14.toFixed(1)}; tick momentum: ${momentum === null ? 'unavailable' : momentum.toFixed(5) + '%'}.`,
    );
}

/** Digit-contract analysis uses digit frequencies/transitions, not price RSI/MACD votes. */
function digitFamily(family: Exclude<ContractFamily, 'rise-fall'>, digits: number[], result: ContractAnalysis, barrier: number) {
    const dist = digitDistribution(digits);
    const transition = digitTransitions(digits);
    const even = dist.counts.filter((_, digit) => digit % 2 === 0).reduce((a, b) => a + b, 0);
    const odd = dist.total - even;
    const safeBarrier = clamp(Math.trunc(barrier), 0, 9);
    const overBarrier = dist.counts.slice(safeBarrier + 1).reduce((a, b) => a + b, 0);
    const underBarrier = dist.counts.slice(0, safeBarrier).reduce((a, b) => a + b, 0);
    const lastDigit = digits[digits.length - 1] ?? null;
    const recentDigits = digits.slice(-100);
    const recentDist = digitDistribution(recentDigits);
    const lastParity = lastDigit === null ? null : lastDigit % 2;
    const parityMatrix = [[0, 0], [0, 0]];
    for (let i = 1; i < digits.length; i++) parityMatrix[digits[i - 1] % 2][digits[i] % 2] += 1;
    const parityNext = lastParity === null ? { frequency: null, count: 0 } : conditionalFrequency(parityMatrix[lastParity], 0);
    const matchNext = lastDigit === null ? { frequency: null, count: 0 } : conditionalFrequency(transition.matrix[lastDigit], lastDigit);
    const barrierStates = digits.map(digit => digit === safeBarrier ? null : digit > safeBarrier ? 1 : 0);
    const barrierMatrix = [[0, 0], [0, 0]];
    // Only count adjacent ticks whose current and next digits are both valid
    // barrier outcomes. An equal-to-barrier digit must break the sequence.
    for (let i = 1; i < barrierStates.length; i++) {
        const previous = barrierStates[i - 1];
        const current = barrierStates[i];
        if (previous !== null && current !== null) barrierMatrix[previous][current] += 1;
    }
    const latestBarrierState = barrierStates[barrierStates.length - 1] ?? null;
    const barrierNext = latestBarrierState === null
        ? { frequency: null, count: 0 }
        : conditionalFrequency(barrierMatrix[latestBarrierState], 1);
    Object.assign(result.metrics, {
        digitEntropyBits: dist.entropy,
        digitEntropyNormalized: dist.entropy / Math.log2(10),
        chiSquareVsUniform: dist.chiSquare,
        dominantDigitFrequency: dist.total ? dist.counts[dist.dominantDigit] / dist.total : null,
        repeatRate: transition.repeatRate,
        evenFrequency: dist.total ? even / dist.total : null,
        oddFrequency: dist.total ? odd / dist.total : null,
        overBarrierFrequency: dist.total ? overBarrier / dist.total : null,
        underBarrierFrequency: dist.total ? underBarrier / dist.total : null,
        recent100EntropyBits: recentDist.entropy,
    });
    Object.assign(result.observations, {
        lastDigit, dominantDigit: dist.dominantDigit, evenCount: even, oddCount: odd,
        overBarrierCount: overBarrier, underBarrierCount: underBarrier, barrier: safeBarrier, transitionCount: transition.transitions,
    });
    if (family === 'even-odd') {
        Object.assign(result.metrics, { conditionalEvenFrequency: parityNext.frequency, conditionalOddFrequency: parityNext.frequency === null ? null : 1 - parityNext.frequency });
        result.observations.conditionalTransitionCount = parityNext.count;
        result.findings.push(`Observed even/odd split: ${even} even / ${odd} odd across ${dist.total} digits.`);
        result.findings.push(`After the latest parity, historical next parity was even ${parityNext.frequency === null ? 'unavailable' : (parityNext.frequency * 100).toFixed(1) + '%'} of the time (${parityNext.count} transitions).`);
    } else if (family === 'over-under') {
        Object.assign(result.metrics, { conditionalOverFrequency: barrierNext.frequency, conditionalUnderFrequency: barrierNext.frequency === null ? null : 1 - barrierNext.frequency });
        result.observations.conditionalTransitionCount = barrierNext.count;
        result.findings.push(`Observed barrier ${safeBarrier}: ${overBarrier} digits above / ${underBarrier} digits below; equal-to-barrier outcomes are excluded.`);
        result.findings.push(`After the latest non-equal barrier state, historical next state was Over ${barrierNext.frequency === null ? 'unavailable' : (barrierNext.frequency * 100).toFixed(1) + '%'} of the time (${barrierNext.count} transitions).`);
    } else {
        Object.assign(result.metrics, { conditionalMatchFrequency: matchNext.frequency, conditionalDifferFrequency: matchNext.frequency === null ? null : 1 - matchNext.frequency });
        result.observations.conditionalTransitionCount = matchNext.count;
        const exactRepeat = lastDigit === null ? 0 : dist.counts[lastDigit];
        result.findings.push(`Last digit ${lastDigit ?? 'unavailable'} appeared ${exactRepeat} times in the full sample.`);
        result.findings.push(`After digit ${lastDigit ?? '—'}, historical next digit matched ${matchNext.frequency === null ? 'unavailable' : (matchNext.frequency * 100).toFixed(1) + '%'} (${matchNext.count} transitions).`);
    }
    result.findings.push(
        `Digit entropy: ${dist.entropy.toFixed(3)} bits (10-digit maximum ${Math.log2(10).toFixed(3)}); normalized ${(dist.entropy / Math.log2(10) * 100).toFixed(1)}%.`,
        `Digit repetition rate: ${(transition.repeatRate * 100).toFixed(1)}%; transitions observed: ${transition.transitions}.`,
        'Frequency deviations and transition patterns are descriptive statistics; they do not establish a predictive edge or authorize a trade.',
    );
}

export function analyzeContractFamily(
    symbol: string,
    family: ContractFamily,
    input: number[],
    decimals: number,
    updatedAt = Date.now(),
    now = Date.now(),
    barrier = 4,
): ContractAnalysis {
    const result = base(symbol, family, input, updatedAt, now);
    if (result.status !== 'READY') return result;
    const quotes = input.filter(value => Number.isFinite(value) && value > 0).slice(-5000);
    if (family === 'rise-fall') riseFall(quotes, result);
    else digitFamily(family, digitsOf(quotes, decimals), result, barrier);
    return result;
}
