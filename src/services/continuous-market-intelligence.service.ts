import { bollingerBands, exponentialMovingAverage, relativeStrengthIndex } from '@/external/indicators';

export interface MarketCandle {
    epoch: number;
    open: number;
    high: number;
    low: number;
    close: number;
}

export interface ContractAvailability {
    contract_type?: string;
    min_contract_duration?: number | string;
    max_contract_duration?: number | string;
    expiry_type?: string;
    [key: string]: unknown;
}

export interface IndicatorSnapshot {
    ema9: number;
    ema21: number;
    ema50: number;
    rsi14: number;
    macd: number;
    macdSignal: number;
    macdHistogram: number;
    bollingerUpper: number;
    bollingerMiddle: number;
    bollingerLower: number;
    atr14: number;
    adx14: number;
    stochasticK: number;
}

export interface TradeRecommendation {
    symbol: string;
    displayName: string;
    direction: 'RISE' | 'FALL' | 'OVER';
    strategy?: 'TREND' | 'DIGIT_OVER';
    qualified?: boolean;
    barrier?: string;
    entryExplanation?: string;
    digitStats?: { sampleSize: number; overCount: number; observedRate: number; confidenceLower: number; breakEvenRate: number };
    contractType: string;
    duration: number;
    durationUnit: 'm' | 't';
    score: number;
    quality: 'HIGH' | 'MODERATE';
    entryPrice: number;
    generatedAt: number;
    indicators?: IndicatorSnapshot;
    confirmations: string[];
    invalidation: string;
}

export interface DigitTick {
    quote: number;
    pipSize: number;
    epoch?: number;
}

const lastDigit = ({ quote, pipSize }: DigitTick): number | null => {
    if (!Number.isFinite(quote) || quote <= 0 || !Number.isFinite(pipSize)) return null;
    const decimals = Math.max(0, Math.min(10, Math.trunc(pipSize)));
    const formatted = quote.toFixed(decimals);
    const digits = formatted.replace('.', '');
    const digit = Number(digits.slice(-1));
    return Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : null;
};

const wilsonLowerBound = (successes: number, sampleSize: number): number => {
    if (sampleSize <= 0) return 0;
    const z = 1.96;
    const p = successes / sampleSize;
    const z2 = z * z;
    const denominator = 1 + z2 / sampleSize;
    const centre = p + z2 / (2 * sampleSize);
    const margin = z * Math.sqrt((p * (1 - p) / sampleSize) + z2 / (4 * sampleSize * sampleSize));
    return (centre - margin) / denominator;
};

/**
 * Validates a DIGITOVER barrier-3 setup against actual Deriv contract availability,
 * the current proposal break-even rate and a 95% Wilson lower bound of recent ticks.
 * Historical digit frequency is descriptive evidence, not a promise of future odds.
 */
export const analyzeDigitOverOpportunity = (
    symbol: string,
    displayName: string,
    rawTicks: DigitTick[],
    availableContracts: ContractAvailability[],
    proposal: { ask_price?: number; payout?: number } | null,
    now = Date.now(),
    barrier = 3
): TradeRecommendation | null => {
    const contractAvailable = availableContracts.some(contract => contract.contract_type === 'DIGITOVER');
    if (!contractAvailable || !proposal) return null;
    const askPrice = Number(proposal.ask_price);
    const payout = Number(proposal.payout);
    if (!Number.isFinite(askPrice) || !Number.isFinite(payout) || askPrice <= 0 || payout <= askPrice) return null;

    const digits = rawTicks.map(lastDigit).filter((digit): digit is number => digit !== null).slice(-1000);
    if (digits.length < 800) return null;
    const overCount = digits.filter(digit => digit > barrier).length;
    const observedRate = overCount / digits.length;
    const confidenceLower = wilsonLowerBound(overCount, digits.length);
    const breakEvenRate = askPrice / payout;
    // Only promote the candidate to a recommendation when the conservative
    // lower bound clears the current proposal break-even by one percentage point.
    // Otherwise retain it as a visible WATCH candidate, never as a spoken signal.
    const qualified = confidenceLower > breakEvenRate + 0.01;
    const score = qualified
        ? Math.min(95, Math.max(60, Math.round(60 + (confidenceLower - breakEvenRate) * 500)))
        : Math.min(59, Math.max(30, Math.round(45 + (confidenceLower - breakEvenRate) * 200)));
    const observedPercent = (observedRate * 100).toFixed(1);
    const lowerPercent = (confidenceLower * 100).toFixed(1);
    const breakEvenPercent = (breakEvenRate * 100).toFixed(1);
    return {
        symbol,
        displayName,
        direction: 'OVER',
        strategy: 'DIGIT_OVER',
        qualified,
        contractType: 'DIGITOVER',
        barrier: String(barrier),
        duration: 1,
        durationUnit: 't',
        score,
        quality: qualified && score >= 75 ? 'HIGH' : 'MODERATE',
        entryPrice: 0,
        generatedAt: now,
        confirmations: [
            'Deriv confirms DIGITOVER is available',
            'At least 800 recent tick digits reviewed',
            qualified ? '95% Wilson lower bound clears current proposal break-even by the required margin' : '95% Wilson lower bound does not clear current proposal break-even by the required margin',
            'Current proposal quote checked for a 1-tick contract',
        ],
        invalidation: 'Do not enter if the live proposal changes so its break-even rate reaches or exceeds the 95% lower confidence bound, or if the digit sample no longer qualifies.',
        digitStats: { sampleSize: digits.length, overCount, observedRate, confidenceLower, breakEvenRate },
        entryExplanation: `${qualified ? 'QUALIFIED CANDIDATE. ' : 'WATCH ONLY — the current sample does not clear the proposal break-even threshold with the required statistical margin. Do not treat this as an entry signal. ' }Manual setup: choose ${displayName} (${symbol}), select Digits → Over, set the barrier to ${barrier}, and set duration to 1 tick. In the last ${digits.length.toLocaleString()} valid ticks, ${observedPercent}% of final digits were above ${barrier}. The conservative 95% lower confidence bound is ${lowerPercent}%, compared with the current proposal break-even rate of ${breakEvenPercent}%. This is historical evidence only, not a prediction; recheck the live quote before any manual entry.`,
    };
};

const finite = (values: number[]) => values.every(Number.isFinite);

const durationInMinutes = (value: unknown): number => {
    if (typeof value === 'number') return value;
    const match = String(value ?? '').trim().match(/^(\d+(?:\.\d+)?)([smhd])$/i);
    if (!match) return Number.NaN;
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    return amount * (unit === 's' ? 1 / 60 : unit === 'm' ? 1 : unit === 'h' ? 60 : 1440);
};
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

const atr = (candles: MarketCandle[], period = 14): number => {
    if (candles.length <= period) return Number.NaN;
    const ranges = candles.slice(1).map((candle, index) => Math.max(
        candle.high - candle.low,
        Math.abs(candle.high - candles[index].close),
        Math.abs(candle.low - candles[index].close)
    ));
    return mean(ranges.slice(-period));
};

const adx = (candles: MarketCandle[], period = 14): number => {
    if (candles.length < period * 2 + 1) return Number.NaN;
    const movements = candles.slice(1).map((candle, index) => {
        const previous = candles[index];
        const up = candle.high - previous.high;
        const down = previous.low - candle.low;
        return {
            plus: up > down && up > 0 ? up : 0,
            minus: down > up && down > 0 ? down : 0,
            range: Math.max(candle.high - candle.low, Math.abs(candle.high - previous.close), Math.abs(candle.low - previous.close)),
        };
    });
    let smoothRange = movements.slice(0, period).reduce((sum, item) => sum + item.range, 0);
    let smoothPlus = movements.slice(0, period).reduce((sum, item) => sum + item.plus, 0);
    let smoothMinus = movements.slice(0, period).reduce((sum, item) => sum + item.minus, 0);
    const dxValues: number[] = [];
    for (let index = period; index < movements.length; index += 1) {
        const current = movements[index];
        smoothRange = smoothRange - smoothRange / period + current.range;
        smoothPlus = smoothPlus - smoothPlus / period + current.plus;
        smoothMinus = smoothMinus - smoothMinus / period + current.minus;
        if (smoothRange <= 0) continue;
        const plusDi = smoothPlus / smoothRange * 100;
        const minusDi = smoothMinus / smoothRange * 100;
        dxValues.push(plusDi + minusDi === 0 ? 0 : Math.abs(plusDi - minusDi) / (plusDi + minusDi) * 100);
    }
    return dxValues.length < period ? Number.NaN : mean(dxValues.slice(-period));
};

const aggregateCandles = (candles: MarketCandle[], minutes: number): MarketCandle[] => {
    const buckets = new Map<number, MarketCandle>();
    candles.forEach(candle => {
        const bucket = Math.floor(candle.epoch / (minutes * 60)) * minutes * 60;
        const current = buckets.get(bucket);
        if (!current) buckets.set(bucket, { ...candle, epoch: bucket });
        else {
            current.high = Math.max(current.high, candle.high);
            current.low = Math.min(current.low, candle.low);
            current.close = candle.close;
        }
    });
    return [...buckets.values()].sort((a, b) => a.epoch - b.epoch);
};

const snapshot = (candles: MarketCandle[]): IndicatorSnapshot | null => {
    if (candles.length < 55) return null;
    const closes = candles.map(candle => candle.close);
    const precision = { field: 'close', pipSize: 10 };
    const macdValues: number[] = [];
    for (let index = 26; index <= candles.length; index += 1) {
        const window = candles.slice(0, index);
        macdValues.push(
            exponentialMovingAverage(window, { ...precision, periods: 12 }) -
            exponentialMovingAverage(window, { ...precision, periods: 26 })
        );
    }
    const macd = macdValues[macdValues.length - 1];
    const macdSignal = exponentialMovingAverage(macdValues, { periods: 9, pipSize: 10 });
    const macdHistogram = macd - macdSignal;
    const [bollingerMiddle, bollingerUpper, bollingerLower] = bollingerBands(candles, {
        ...precision, periods: 20, stdDevUp: 2, stdDevDown: 2,
    });
    const highest = Math.max(...candles.slice(-14).map(candle => candle.high));
    const lowest = Math.min(...candles.slice(-14).map(candle => candle.low));
    const lastClose = closes[closes.length - 1];
    const stochasticK = highest === lowest ? 50 : ((lastClose - lowest) / (highest - lowest)) * 100;
    const result = {
        ema9: exponentialMovingAverage(candles, { ...precision, periods: 9 }),
        ema21: exponentialMovingAverage(candles, { ...precision, periods: 21 }),
        ema50: exponentialMovingAverage(candles, { ...precision, periods: 50 }),
        rsi14: relativeStrengthIndex(candles, { ...precision, periods: 14 }),
        macd,
        macdSignal,
        macdHistogram,
        bollingerUpper,
        bollingerMiddle,
        bollingerLower,
        atr14: atr(candles),
        adx14: adx(candles),
        stochasticK,
    };
    return finite(Object.values(result)) ? result : null;
};

/**
 * Deterministic multi-timeframe analysis. It describes a qualified setup only
 * when 1m, 5m and 15m trend/oscillator evidence agrees and Deriv confirms a
 * matching CALL/PUT contract is currently available.
 */
export const analyzeTradeOpportunity = (
    symbol: string,
    displayName: string,
    rawCandles: MarketCandle[],
    availableContracts: ContractAvailability[],
    now = Date.now(),
    fifteenMinuteCandles?: MarketCandle[],
    liveTickPrices?: number[]
): TradeRecommendation | null => {
    const candles = rawCandles
        .filter(candle => finite([candle.epoch, candle.open, candle.high, candle.low, candle.close]) &&
            candle.open > 0 && candle.high > 0 && candle.low > 0 && candle.close > 0 &&
            candle.high >= Math.max(candle.open, candle.close) && candle.low <= Math.min(candle.open, candle.close))
        .sort((a, b) => a.epoch - b.epoch)
        .filter((candle, index, all) => index === 0 || candle.epoch > all[index - 1].epoch)
        .slice(-1000);

    if (candles.length < 60) return null;
    const last = candles[candles.length - 1];
    if (now - last.epoch * 1000 > 120_000) return null;

    const one = snapshot(candles);
    const five = snapshot(aggregateCandles(candles, 5));
    const fifteen = snapshot(fifteenMinuteCandles?.length ? fifteenMinuteCandles : aggregateCandles(candles, 15));
    if (!one || !five || !fifteen) return null;

    const up = one.ema9 > one.ema21 && one.ema21 > one.ema50 &&
        five.ema9 > five.ema21 && fifteen.ema9 > fifteen.ema21 &&
        one.macdHistogram > 0 && five.macdHistogram > 0 &&
        one.rsi14 >= 52 && one.rsi14 <= 68 && five.rsi14 >= 50 && five.rsi14 <= 70 &&
        one.adx14 >= 18 && last.close > one.bollingerMiddle &&
        one.stochasticK >= 50 && one.stochasticK <= 85;
    const down = one.ema9 < one.ema21 && one.ema21 < one.ema50 &&
        five.ema9 < five.ema21 && fifteen.ema9 < fifteen.ema21 &&
        one.macdHistogram < 0 && five.macdHistogram < 0 &&
        one.rsi14 <= 48 && one.rsi14 >= 32 && five.rsi14 <= 50 && five.rsi14 >= 30 &&
        one.adx14 >= 18 && last.close < one.bollingerMiddle &&
        one.stochasticK <= 50 && one.stochasticK >= 15;
    if (!up && !down) return null;

    if (liveTickPrices) {
        const recentTicks = liveTickPrices.filter(value => Number.isFinite(value) && value > 0).slice(-40);
        if (recentTicks.length < 20) return null;
        const tickChange = recentTicks[recentTicks.length - 1] - recentTicks[0];
        const alignedMoves = recentTicks.slice(1).filter((value, index) =>
            up ? value >= recentTicks[index] : value <= recentTicks[index]
        ).length;
        if ((up && tickChange <= 0) || (down && tickChange >= 0) || alignedMoves / (recentTicks.length - 1) < 0.52) return null;
    }

    const direction = up ? 'RISE' : 'FALL';
    const contractType = up ? 'CALL' : 'PUT';
    const matching = availableContracts.find(contract =>
        contract.contract_type === contractType &&
        durationInMinutes(contract.min_contract_duration ?? '1m') <= 5 &&
        durationInMinutes(contract.max_contract_duration) >= 5 &&
        (!contract.expiry_type || ['intraday', 'daily', 'tradable'].includes(String(contract.expiry_type)))
    );
    if (!matching) return null;

    const confirmations = [
        '1m EMA 9/21/50 alignment',
        '5m and 15m trend confirmation',
        'MACD momentum agreement',
        'RSI momentum filter',
        'ADX trend-strength filter',
        'Bollinger position and stochastic confirmation',
        'Deriv contract availability verified',
    ];
    const score = Math.min(100, Math.round(
        35 + Math.min(one.adx14, 40) * 0.5 +
        Math.min(Math.abs(one.macdHistogram) / Math.max(one.atr14, 1e-9) * 100, 12) +
        (Math.abs(one.rsi14 - 50) * 0.25)
    ));
    return {
        symbol, displayName, direction, contractType, duration: 5, durationUnit: 'm',
        score, quality: score >= 70 ? 'HIGH' : 'MODERATE',
        entryPrice: last.close, generatedAt: now, indicators: one, confirmations, strategy: 'TREND', qualified: true,
        entryExplanation: up
            ? 'Consider a manual entry only after the live price holds above the 1m EMA 21 and the next tick sequence remains aligned with the 5m and 15m trend.'
            : 'Consider a manual entry only after the live price holds below the 1m EMA 21 and the next tick sequence remains aligned with the 5m and 15m trend.',
        invalidation: up ? 'Invalidate if price closes below the 1m EMA 21 or momentum alignment breaks.' :
            'Invalidate if price closes above the 1m EMA 21 or momentum alignment breaks.',
    };
};

export const rankTradeOpportunities = (items: TradeRecommendation[]): TradeRecommendation[] =>
    [...items].sort((a, b) => Number(b.qualified !== false) - Number(a.qualified !== false) || b.score - a.score || b.generatedAt - a.generatedAt);
