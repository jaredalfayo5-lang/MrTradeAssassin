/**
 * Fifteen independent Deriv market-analysis specialists.
 *
 * These engines are deliberately advisory-only. They do not emit executable
 * signals, change model approval, or bypass the existing execution/risk gates.
 * Each specialist owns a distinct calculation path and reports its own evidence.
 */
export type IndependentBotId =
    | 'trend' | 'breakout' | 'reversal' | 'mean-reversion' | 'momentum'
    | 'volatility-regime' | 'range-compression' | 'support-resistance'
    | 'macd-momentum' | 'stochastic-cycle' | 'cci-cycle' | 'acceleration'
    | 'swing-structure' | 'price-channel' | 'tick-sequence';

export type IndependentBotAnalysis = {
    id: IndependentBotId;
    name: string;
    specialty: string;
    status: 'READY' | 'WARMING_UP' | 'STALE' | 'NO_DATA';
    symbol: string;
    sampleSize: number;
    updatedAt: number;
    bias: 'UP' | 'DOWN' | 'NEUTRAL' | 'UNAVAILABLE';
    score: number | null;
    metrics: Record<string, number | null>;
    explanation: string;
    signalAuthority: false;
};

type Specialist = {
    id: IndependentBotId;
    name: string;
    specialty: string;
    analyze: (q: number[]) => { bias: IndependentBotAnalysis['bias']; score: number; metrics: Record<string, number | null>; explanation: string };
};

const mean = (v: number[]) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
const sd = (v: number[]) => { const m = mean(v); return Math.sqrt(mean(v.map(x => (x - m) ** 2))); };
const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const ema = (v: number[], n: number): number => {
    if (!v.length) return 0;
    const seed = mean(v.slice(0, Math.min(n, v.length)));
    const alpha = 2 / (n + 1);
    return v.slice(Math.min(n, v.length)).reduce((acc, x) => alpha * x + (1 - alpha) * acc, seed);
};
const returns = (q: number[]) => q.slice(1).map((x, i) => x - q[i]);
const biasFrom = (v: number, threshold: number): IndependentBotAnalysis['bias'] =>
    v > threshold ? 'UP' : v < -threshold ? 'DOWN' : 'NEUTRAL';
const safeRatio = (a: number, b: number) => Math.abs(b) < 1e-12 ? 0 : a / b;

const SPECIALISTS: Specialist[] = [
    { id: 'trend', name: 'ASSASSIN TREND AI', specialty: 'EMA structure and trend persistence', analyze: q => {
        const e9 = ema(q.slice(-120), 9), e21 = ema(q.slice(-120), 21), e50 = ema(q.slice(-160), 50);
        const spread = safeRatio(e9 - e50, q[q.length - 1]) * 10000;
        const slope = safeRatio(q[q.length - 1] - q[Math.max(0, q.length - 21)], q[q.length - 1]) * 10000;
        return { bias: biasFrom(spread + slope, 0.03), score: clamp(Math.abs(spread + slope) * 12), metrics: { ema9: e9, ema21: e21, ema50: e50, spreadBps: spread, slopeBps: slope }, explanation: 'EMA alignment and 20-tick price slope; not a forecast.' };
    }},
    { id: 'breakout', name: 'ASSASSIN BREAKOUT AI', specialty: 'Range escape and breakout persistence', analyze: q => {
        const w = q.slice(-52, -2), last = q[q.length - 1], high = Math.max(...w), low = Math.min(...w);
        const range = Math.max(1e-12, high - low), position = (last - low) / range;
        const prior = q[q.length - 2], persistence = last > high && prior > high ? 1 : last < low && prior < low ? -1 : 0;
        return { bias: persistence > 0 ? 'UP' : persistence < 0 ? 'DOWN' : 'NEUTRAL', score: clamp(Math.abs(last - (persistence > 0 ? high : low)) / range * 100), metrics: { priorRangeHigh: high, priorRangeLow: low, rangePosition: position, breakoutPersistence: persistence }, explanation: 'Checks a two-tick close beyond the preceding 50-tick range.' };
    }},
    { id: 'reversal', name: 'ASSASSIN REVERSAL AI', specialty: 'Exhaustion and snapback evidence', analyze: q => {
        const w = q.slice(-15), changes = returns(w), down = changes.filter(x => x < 0).reduce((s, x) => s + -x, 0), up = changes.filter(x => x > 0).reduce((s, x) => s + x, 0);
        const imbalance = safeRatio(up - down, up + down);
        const tail = q.slice(-4), rebound = tail[3] - tail[0];
        const v = -imbalance * 100 + Math.sign(rebound) * 12;
        return { bias: biasFrom(v, 18), score: clamp(Math.abs(v)), metrics: { recentUpMove: up, recentDownMove: down, pressureImbalance: imbalance, lastFourTickMove: rebound }, explanation: 'Measures short-window directional exhaustion and the latest rebound; reversal risk remains high.' };
    }},
    { id: 'mean-reversion', name: 'ASSASSIN MEAN REVERSION AI', specialty: 'Deviation from rolling mean', analyze: q => {
        const w = q.slice(-100), m = mean(w), sigma = sd(w), z = safeRatio(q[q.length - 1] - m, sigma);
        return { bias: biasFrom(-z, 1.25), score: clamp(Math.abs(z) * 25), metrics: { rollingMean: m, rollingDeviation: sigma, zScore: z }, explanation: 'Reports distance from a 100-tick mean; extreme deviation is not proof of reversion.' };
    }},
    { id: 'momentum', name: 'ASSASSIN MOMENTUM AI', specialty: 'Multi-horizon rate of change', analyze: q => {
        const last = q[q.length - 1], r5 = safeRatio(last - q[q.length - 6], q[q.length - 6]) * 10000, r20 = safeRatio(last - q[q.length - 21], q[q.length - 21]) * 10000, r60 = safeRatio(last - q[q.length - 61], q[q.length - 61]) * 10000;
        const v = r5 * .5 + r20 * .3 + r60 * .2;
        return { bias: biasFrom(v, .02), score: clamp(Math.abs(v) * 15), metrics: { roc5Bps: r5, roc20Bps: r20, roc60Bps: r60, compositeMomentum: v }, explanation: 'Compares short, medium and longer tick-return horizons.' };
    }},
    { id: 'volatility-regime', name: 'ASSASSIN VOLATILITY AI', specialty: 'Volatility state and expansion', analyze: q => {
        const r = returns(q.slice(-121)), short = sd(r.slice(-20)), long = sd(r.slice(-100)), ratio = safeRatio(short, long);
        return { bias: 'NEUTRAL', score: clamp(Math.abs(ratio - 1) * 60), metrics: { shortMoveDeviation: short, baselineMoveDeviation: long, volatilityRatio: ratio }, explanation: ratio > 1.5 ? 'Short-window volatility is expanding relative to baseline.' : ratio < .65 ? 'Short-window volatility is contracting relative to baseline.' : 'Short-window volatility is near its baseline.' };
    }},
    { id: 'range-compression', name: 'ASSASSIN RANGE COMPRESSION AI', specialty: 'Quiet-range and compression detection', analyze: q => {
        const short = q.slice(-20), base = q.slice(-100), sr = Math.max(...short) - Math.min(...short), br = Math.max(...base) - Math.min(...base), ratio = safeRatio(sr, br);
        return { bias: 'NEUTRAL', score: clamp((1 - ratio) * 100), metrics: { shortRange: sr, baselineRange: br, compressionRatio: ratio }, explanation: ratio < .25 ? 'The latest 20 ticks occupy a compressed fraction of the 100-tick range.' : 'No strong range compression detected.' };
    }},
    { id: 'support-resistance', name: 'ASSASSIN LEVELS AI', specialty: 'Local extrema and proximity', analyze: q => {
        const w = q.slice(-100, -1), last = q[q.length - 1], high = Math.max(...w), low = Math.min(...w), range = Math.max(1e-12, high - low);
        const dHigh = (high - last) / range, dLow = (last - low) / range;
        const bias = dHigh < .04 ? 'UP' : dLow < .04 ? 'DOWN' : 'NEUTRAL';
        return { bias, score: clamp((1 - Math.min(dHigh, dLow)) * 100), metrics: { localResistance: high, localSupport: low, distanceToResistance: dHigh, distanceToSupport: dLow }, explanation: 'Identifies proximity to rolling extremes; a level can break or reject.' };
    }},
    { id: 'macd-momentum', name: 'ASSASSIN MACD AI', specialty: 'EMA spread and signal-line momentum', analyze: q => {
        const w = q.slice(-180), line = ema(w, 12) - ema(w, 26), prior = ema(w.slice(0, -5), 12) - ema(w.slice(0, -5), 26), hist = line - prior;
        return { bias: biasFrom(line + hist, Math.max(1e-10, Math.abs(q[q.length - 1]) * 1e-7)), score: clamp(Math.abs(safeRatio(line + hist, q[q.length - 1])) * 1e8), metrics: { macdLine: line, macdChange: hist }, explanation: 'Uses fast/slow EMA spread and its recent change.' };
    }},
    { id: 'stochastic-cycle', name: 'ASSASSIN STOCHASTIC AI', specialty: 'Rolling price-location oscillator', analyze: q => {
        const w = q.slice(-14), high = Math.max(...w), low = Math.min(...w), k = high > low ? safeRatio(q[q.length - 1] - low, high - low) * 100 : 50;
        return { bias: k > 85 ? 'DOWN' : k < 15 ? 'UP' : 'NEUTRAL', score: clamp(Math.max(k - 50, 50 - k) * 2), metrics: { stochasticK: k, rollingHigh: high, rollingLow: low }, explanation: 'Locates the latest quote within its 14-tick high-low range.' };
    }},
    { id: 'cci-cycle', name: 'ASSASSIN CCI AI', specialty: 'Mean deviation and cycle extremes', analyze: q => {
        const w = q.slice(-20), m = mean(w), md = mean(w.map(x => Math.abs(x - m))), cci = safeRatio(q[q.length - 1] - m, .015 * md);
        return { bias: cci > 100 ? 'UP' : cci < -100 ? 'DOWN' : 'NEUTRAL', score: clamp(Math.abs(cci) / 2), metrics: { cci20: cci, meanDeviation: md }, explanation: 'Calculates a tick-price CCI-style deviation; threshold crossings are descriptive.' };
    }},
    { id: 'acceleration', name: 'ASSASSIN ACCELERATION AI', specialty: 'Change in tick momentum', analyze: q => {
        const r = returns(q.slice(-31)), recent = mean(r.slice(-5)), prior = mean(r.slice(-20, -5)), acceleration = recent - prior;
        return { bias: biasFrom(acceleration, Math.max(1e-12, sd(r) * .08)), score: clamp(Math.abs(safeRatio(acceleration, sd(r))) * 20), metrics: { recentAverageMove: recent, priorAverageMove: prior, acceleration }, explanation: 'Compares the latest five-tick mean move with the preceding 15-tick mean.' };
    }},
    { id: 'swing-structure', name: 'ASSASSIN SWING AI', specialty: 'Higher-high / lower-low structure', analyze: q => {
        const w = q.slice(-80), highs: number[] = [], lows: number[] = [];
        for (let i = 2; i < w.length - 2; i++) { if (w[i] > w[i-1] && w[i] > w[i-2] && w[i] > w[i+1] && w[i] > w[i+2]) highs.push(w[i]); if (w[i] < w[i-1] && w[i] < w[i-2] && w[i] < w[i+1] && w[i] < w[i+2]) lows.push(w[i]); }
        const risingHighs = highs.length > 1 && highs[highs.length - 1] > highs[highs.length - 2], risingLows = lows.length > 1 && lows[lows.length - 1] > lows[lows.length - 2];
        const fallingHighs = highs.length > 1 && highs[highs.length - 1] < highs[highs.length - 2], fallingLows = lows.length > 1 && lows[lows.length - 1] < lows[lows.length - 2];
        const bias = risingHighs && risingLows ? 'UP' : fallingHighs && fallingLows ? 'DOWN' : 'NEUTRAL';
        return { bias, score: bias === 'NEUTRAL' ? 0 : 70, metrics: { swingHighCount: highs.length, swingLowCount: lows.length, higherHigh: risingHighs ? 1 : 0, higherLow: risingLows ? 1 : 0, lowerHigh: fallingHighs ? 1 : 0, lowerLow: fallingLows ? 1 : 0 }, explanation: 'Compares the two latest confirmed local swing highs and lows.' };
    }},
    { id: 'price-channel', name: 'ASSASSIN CHANNEL AI', specialty: 'Donchian-style channel position', analyze: q => {
        const w = q.slice(-55, -1), high = Math.max(...w), low = Math.min(...w), width = Math.max(1e-12, high - low), position = (q[q.length - 1] - low) / width;
        return { bias: position > 1 ? 'UP' : position < 0 ? 'DOWN' : 'NEUTRAL', score: clamp(Math.max(position - 1, -position) * 100), metrics: { channelHigh: high, channelLow: low, channelPosition: position }, explanation: 'Measures price position relative to the preceding 54-tick channel.' };
    }},
    { id: 'tick-sequence', name: 'ASSASSIN TICK SEQUENCE AI', specialty: 'Directional run and alternation statistics', analyze: q => {
        const r = returns(q.slice(-61)), signs = r.map(x => Math.sign(x)).filter(x => x !== 0), last = signs[signs.length - 1] || 0;
        let run = 0; for (let i = signs.length - 1; i >= 0 && signs[i] === last; i--) run++;
        const same = signs.slice(1).filter((x, i) => x === signs[i]).length, persistence = safeRatio(same, Math.max(1, signs.length - 1));
        return { bias: run >= 4 ? (last > 0 ? 'UP' : 'DOWN') : 'NEUTRAL', score: clamp(run * 15), metrics: { currentRunLength: run, directionalPersistence: persistence, nonZeroMoves: signs.length }, explanation: 'Reports current same-direction tick run and adjacent sign persistence.' };
    }},
];

export const INDEPENDENT_AI_BOT_COUNT = SPECIALISTS.length;
export const INDEPENDENT_AI_BOT_IDS = SPECIALISTS.map(item => item.id);

export function analyzeIndependentAIBots(symbol: string, quotes: number[], updatedAt: number, now = Date.now()): IndependentBotAnalysis[] {
    const clean = Array.isArray(quotes) ? quotes.filter(x => Number.isFinite(x) && x > 0).slice(-5000) : [];
    const stale = !updatedAt || now - updatedAt > 15_000;
    return SPECIALISTS.map(specialist => {
        const base = { id: specialist.id, name: specialist.name, specialty: specialist.specialty, symbol, sampleSize: clean.length, updatedAt, signalAuthority: false as const };
        if (!clean.length) return { ...base, status: 'NO_DATA' as const, bias: 'UNAVAILABLE' as const, score: null, metrics: {}, explanation: 'Waiting for valid Deriv tick data.' };
        if (stale) return { ...base, status: 'STALE' as const, bias: 'UNAVAILABLE' as const, score: null, metrics: {}, explanation: 'Market feed is stale. Analysis is suspended.' };
        if (clean.length < 5000) return { ...base, status: 'WARMING_UP' as const, bias: 'UNAVAILABLE' as const, score: null, metrics: {}, explanation: 'Collecting the required 5,000 valid ticks. No candidate assessment is available.' };
        const result = specialist.analyze(clean);
        return { ...base, status: 'READY' as const, bias: result.bias, score: result.score, metrics: result.metrics, explanation: result.explanation };
    });
}
