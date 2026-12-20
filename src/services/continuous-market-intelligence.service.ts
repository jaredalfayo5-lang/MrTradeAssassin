export interface MarketCandle {
    epoch: number; open: number; high: number; low: number; close: number;
}
export interface ContractAvailability {
    contract_type?: string; min_contract_duration?: number | string; max_contract_duration?: number | string;
    expiry_type?: string; [key: string]: unknown;
}
export interface IndicatorSnapshot {
    ema9: number; ema21: number; ema50: number; rsi14: number; macd: number; macdSignal: number;
    macdHistogram: number; bollingerUpper: number; bollingerMiddle: number; bollingerLower: number;
    atr14: number; adx14: number; stochasticK: number;
}
export interface TradeRecommendation {
    symbol: string; displayName: string; direction: 'RISE' | 'FALL' | 'OVER';
    strategy?: 'TREND' | 'DIGIT_OVER'; qualified?: boolean; barrier?: string; entryExplanation?: string;
    contractType: string; duration: number; durationUnit: 'm' | 't'; score: number;
    quality: 'HIGH' | 'MODERATE'; entryPrice: number; generatedAt: number;
    indicators?: IndicatorSnapshot; confirmations: string[]; invalidation: string;
}
export interface DigitTick { quote: number; pipSize: number; epoch?: number; }

/** Market-data validation only. This module no longer creates trading signals. */
export const isValidMarketCandle = (candle: MarketCandle): boolean =>
    [candle.epoch, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)
    && candle.epoch > 0 && candle.open > 0 && candle.high > 0 && candle.low > 0 && candle.close > 0
    && candle.high >= Math.max(candle.open, candle.close)
    && candle.low <= Math.min(candle.open, candle.close);


/** True only while a market tick timestamp is recent and not in the future. */
export const isMarketDataFresh = (lastTickAt: number, now = Date.now(), maxAgeMs = 15_000): boolean =>
    Number.isFinite(lastTickAt) && Number.isFinite(now) && Number.isFinite(maxAgeMs)
    && lastTickAt > 0 && now >= lastTickAt && maxAgeMs >= 0 && now - lastTickAt <= maxAgeMs;
