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
    direction: 'RISE' | 'FALL';
    contractType: string;
    duration: number;
    durationUnit: 'm';
    score: number;
    quality: 'HIGH' | 'MODERATE';
    entryPrice: number;
    generatedAt: number;
    indicators: IndicatorSnapshot;
    confirmations: string[];
    invalidation: string;
}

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

const ema = (values: number[], period: number): number => {
    if (values.length < period) return Number.NaN;
    const multiplier = 2 / (period + 1);
    let value = mean(values.slice(0, period));
    for (const next of values.slice(period)) value = next * multiplier + value * (1 - multiplier);
    return value;
};

const rsi = (values: number[], period = 14): number => {
    if (values.length <= period) return Number.NaN;
    let gains = 0;
    let losses = 0;
    for (let index = 1; index <= period; index += 1) {
        const change = values[index] - values[index - 1];
        gains += Math.max(change, 0);
        losses += Math.max(-change, 0);
    }
    let averageGain = gains / period;
    let averageLoss = losses / period;
    for (let index = period + 1; index < values.length; index += 1) {
        const change = values[index] - values[index - 1];
        averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
        averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    }
    if (averageLoss === 0) return averageGain === 0 ? 50 : 100;
    return 100 - 100 / (1 + averageGain / averageLoss);
};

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
    if (candles.length <= period + 1) return Number.NaN;
    const directional = candles.slice(1).map((candle, index) => {
        const previous = candles[index];
        const up = candle.high - previous.high;
        const down = previous.low - candle.low;
        return {
            plus: up > down && up > 0 ? up : 0,
            minus: down > up && down > 0 ? down : 0,
            range: Math.max(candle.high - candle.low, Math.abs(candle.high - previous.close), Math.abs(candle.low - previous.close)),
        };
    }).slice(-period);
    const tr = directional.reduce((sum, item) => sum + item.range, 0);
    if (!tr) return 0;
    const plus = directional.reduce((sum, item) => sum + item.plus, 0) / tr * 100;
    const minus = directional.reduce((sum, item) => sum + item.minus, 0) / tr * 100;
    return plus + minus === 0 ? 0 : Math.abs(plus - minus) / (plus + minus) * 100;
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
    const fast = ema(closes, 12);
    const slow = ema(closes, 26);
    const macdValues: number[] = [];
    for (let index = 26; index <= closes.length; index += 1) {
        macdValues.push(ema(closes.slice(0, index), 12) - ema(closes.slice(0, index), 26));
    }
    const macdSignal = ema(macdValues, 9);
    const macd = macdValues[macdValues.length - 1];
    const last20 = closes.slice(-20);
    const middle = mean(last20);
    const deviation = Math.sqrt(mean(last20.map(value => (value - middle) ** 2)));
    const highs = candles.slice(-14).map(candle => candle.high);
    const lows = candles.slice(-14).map(candle => candle.low);
    const highest = Math.max(...highs);
    const lowest = Math.min(...lows);
    const stochasticK = highest === lowest ? 50 : ((closes[closes.length - 1] - lowest) / (highest - lowest)) * 100;
    const result = {
        ema9: ema(closes, 9),
        ema21: ema(closes, 21),
        ema50: ema(closes, 50),
        rsi14: rsi(closes),
        macd,
        macdSignal,
        macdHistogram: macd - macdSignal,
        bollingerUpper: middle + deviation * 2,
        bollingerMiddle: middle,
        bollingerLower: middle - deviation * 2,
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
    fifteenMinuteCandles?: MarketCandle[]
): TradeRecommendation | null => {
    const candles = rawCandles
        .filter(candle => finite([candle.epoch, candle.open, candle.high, candle.low, candle.close]) &&
            candle.open > 0 && candle.high > 0 && candle.low > 0 && candle.close > 0 &&
            candle.high >= Math.max(candle.open, candle.close) && candle.low <= Math.min(candle.open, candle.close))
        .sort((a, b) => a.epoch - b.epoch)
        .filter((candle, index, all) => index === 0 || candle.epoch > all[index - 1].epoch)
        .slice(-600);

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
        entryPrice: last.close, generatedAt: now, indicators: one, confirmations,
        invalidation: up ? 'Invalidate if price closes below the 1m EMA 21 or momentum alignment breaks.' :
            'Invalidate if price closes above the 1m EMA 21 or momentum alignment breaks.',
    };
};

export const rankTradeOpportunities = (items: TradeRecommendation[]): TradeRecommendation[] =>
    [...items].sort((a, b) => b.score - a.score || b.generatedAt - a.generatedAt);
