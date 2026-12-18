/**
 * Shared, zero-cost technical analysis for live Deriv tick streams.
 *
 * Produces advisory-only technical context. It is deliberately separate from
 * validated ML artifacts and cannot authorize trade execution.
 */
export type TechnicalDirection = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type TechnicalAnalysis = {
    symbol: string;
    direction: TechnicalDirection;
    confidence: number;
    score: number;
    eligibleForExecution: false;
    status: 'READY' | 'INSUFFICIENT_DATA' | 'CONFLICTING' | 'STALE';
    indicators: {
        emaFast: number | null;
        emaSlow: number | null;
        rsi: number | null;
        macd: number | null;
        macdSignal: number | null;
        atr: number | null;
        bollingerUpper: number | null;
        bollingerMiddle: number | null;
        bollingerLower: number | null;
        momentumPct: number | null;
    };
    reasons: string[];
    sampleSize: number;
    calculatedAt: number;
};
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
function ema(values: number[], period: number): number | null {
    if (values.length < period) return null;
    const alpha = 2 / (period + 1);
    let result = mean(values.slice(0, period));
    for (const value of values.slice(period)) result = alpha * value + (1 - alpha) * result;
    return result;
}
function rsi(values: number[], period = 14): number | null {
    if (values.length <= period) return null;
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
        const change = values[i] - values[i - 1];
        if (change > 0) gains += change; else losses -= change;
    }
    let avgGain = gains / period, avgLoss = losses / period;
    for (let i = period + 1; i < values.length; i++) {
        const change = values[i] - values[i - 1];
        avgGain = (avgGain * (period - 1) + Math.max(0, change)) / period;
        avgLoss = (avgLoss * (period - 1) + Math.max(0, -change)) / period;
    }
    if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
    return 100 - 100 / (1 + avgGain / avgLoss);
}
function stdDev(values: number[], average: number) {
    return Math.sqrt(mean(values.map(value => (value - average) ** 2)));
}
export function analyzeDerivTicks(symbol: string, input: number[], updatedAt = Date.now()): TechnicalAnalysis {
    const quotes = input.filter(value => Number.isFinite(value) && value > 0).slice(-500);
    const empty = {
        emaFast: null, emaSlow: null, rsi: null, macd: null, macdSignal: null,
        atr: null, bollingerUpper: null, bollingerMiddle: null, bollingerLower: null, momentumPct: null,
    };
    const base = { symbol, direction: 'NEUTRAL' as const, confidence: 0, score: 0, eligibleForExecution: false as const, indicators: empty, reasons: [] as string[], sampleSize: quotes.length, calculatedAt: Date.now() };
    if (Date.now() - updatedAt > 15_000) return { ...base, status: 'STALE' };
    if (quotes.length < 60) return { ...base, status: 'INSUFFICIENT_DATA', reasons: ['Waiting for at least 60 valid live ticks.'] };
    const fast = ema(quotes, 9), slow = ema(quotes, 21);
    const rsiValue = rsi(quotes, 14);
    // Build MACD in one pass; recalculating EMA over every growing prefix was quadratic per live tick.
    const alpha12 = 2 / 13, alpha26 = 2 / 27;
    let fastEma = mean(quotes.slice(0, 12));
    for (let i = 12; i < 26; i++) fastEma = alpha12 * quotes[i] + (1 - alpha12) * fastEma;
    let slowEma = mean(quotes.slice(0, 26));
    const macdSeries = [fastEma - slowEma];
    for (let i = 26; i < quotes.length; i++) {
        fastEma = alpha12 * quotes[i] + (1 - alpha12) * fastEma;
        slowEma = alpha26 * quotes[i] + (1 - alpha26) * slowEma;
        macdSeries.push(fastEma - slowEma);
    }
    const macd = macdSeries[macdSeries.length - 1] ?? null;
    const macdSignal = macdSeries.length >= 9 ? ema(macdSeries, 9) : null;
    const window = quotes.slice(-20), middle = mean(window), deviation = stdDev(window, middle);
    const returns = quotes.slice(-15).slice(1).map((value, index) => Math.abs(value - quotes.slice(-15)[index]));
    const atr = returns.length ? mean(returns) : null;
    const momentumPct = quotes.length > 10 ? ((quotes[quotes.length - 1] / quotes[quotes.length - 11]) - 1) * 100 : null;
    const indicators = {
        emaFast: fast, emaSlow: slow, rsi: rsiValue, macd, macdSignal, atr,
        bollingerUpper: middle + 2 * deviation, bollingerMiddle: middle, bollingerLower: middle - 2 * deviation, momentumPct,
    };
    const votes: number[] = [];
    if (fast !== null && slow !== null && fast !== slow) votes.push(fast > slow ? 1 : -1);
    if (macd !== null && macdSignal !== null && macd !== macdSignal) votes.push(macd > macdSignal ? 1 : -1);
    if (momentumPct !== null && Math.abs(momentumPct) > 0.00001) votes.push(momentumPct > 0 ? 1 : -1);
    if (rsiValue !== null && rsiValue >= 55 && rsiValue < 75) votes.push(1);
    else if (rsiValue !== null && rsiValue <= 45 && rsiValue > 25) votes.push(-1);
    const bullish = votes.filter(vote => vote > 0).length;
    const bearish = votes.filter(vote => vote < 0).length;
    const agreement = votes.length ? Math.max(bullish, bearish) / votes.length : 0;
    const direction = bullish > bearish ? 'BULLISH' : bearish > bullish ? 'BEARISH' : 'NEUTRAL';
    const conflict = votes.length < 3 || agreement < 0.75 || bullish === bearish;
    const reasons = [
        `Indicator agreement: ${Math.round(agreement * 100)}% across ${votes.length} directional checks.`,
        `RSI(14): ${rsiValue === null ? 'warming up' : rsiValue.toFixed(1)}.`,
        `EMA(9/21): ${fast === null || slow === null ? 'warming up' : fast > slow ? 'fast above slow' : fast < slow ? 'fast below slow' : 'flat'}.`,
        'Technical analysis is advisory only; no profitability or predictive edge is assumed.',
    ];
    return {
        ...base, direction: conflict ? 'NEUTRAL' : direction,
        confidence: conflict ? 0 : agreement,
        score: conflict ? 0 : Math.round(agreement * 100),
        status: conflict ? 'CONFLICTING' : 'READY', indicators, reasons,
    };
}
