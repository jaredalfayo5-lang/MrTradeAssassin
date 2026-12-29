/**
 * Deterministic, advisory technical-indicator provider for Alpha Bot.
 * It deliberately emits Rise/Fall candidates only. Digit contracts require
 * contract-specific statistical evidence and are never inferred from trend indicators.
 */
export type TechnicalIndicatorSignal = {
  symbol: string;
  contractType: 'CALL' | 'PUT';
  direction: 'RISE' | 'FALL';
  score: number;
  qualified: boolean;
  generatedAt: number;
  entryPrice: number;
  indicators: {
    ema9: number; ema21: number; ema50: number; rsi14: number;
    macdHistogram: number; bollingerMiddle: number; atr14: number;
    adx14: number; stochasticK: number;
  };
  confirmations: string[];
  invalidation: string;
  provider: 'technical-indicators';
  providerVersion: '1.0.0';
};

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const ema = (v: number[], period: number) => {
  const k = 2 / (period + 1);
  return v.slice(1).reduce((acc, x) => acc + k * (x - acc), v[0]);
};
const rsi = (v: number[]) => {
  let gains = 0, losses = 0;
  for (let i = v.length - 14; i < v.length; i++) {
    const d = v[i] - v[i - 1];
    if (d > 0) gains += d; else losses -= d;
  }
  if (losses === 0) return gains === 0 ? 50 : 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
};
const stddev = (v: number[]) => {
  const m = mean(v);
  return Math.sqrt(mean(v.map(x => (x - m) ** 2)));
};
const trueRanges = (v: number[]) => v.slice(1).map((x, i) => Math.abs(x - v[i]));
const stochastic = (v: number[]) => {
  const w = v.slice(-14), lo = Math.min(...w), hi = Math.max(...w);
  return hi === lo ? 50 : ((w[w.length - 1] - lo) / (hi - lo)) * 100;
};

/** Returns null until enough clean, recent observations exist. */
export function analyzeTechnicalIndicators(
  symbol: string, quotes: number[], now = Date.now(), lastTickAt = now,
): TechnicalIndicatorSignal | null {
  if (!symbol || !Array.isArray(quotes) || quotes.length < 60 ||
      !quotes.every(Number.isFinite) || quotes.some(x => x <= 0) ||
      !Number.isFinite(lastTickAt) || now - lastTickAt > 15_000 || lastTickAt > now + 2_000) return null;
  const ema9 = ema(quotes.slice(-90), 9);
  const ema21 = ema(quotes.slice(-120), 21);
  const ema50 = ema(quotes.slice(-180), 50);
  const rsi14 = rsi(quotes);
  const fast = ema(quotes.slice(-90), 12), slow = ema(quotes.slice(-120), 26);
  const macdLine = fast - slow;
  const signalLine = ema([...quotes.slice(-35).map((_, i, a) => {
    const end = quotes.length - a.length + i + 1;
    return ema(quotes.slice(Math.max(0, end - 26), end), 12) - ema(quotes.slice(Math.max(0, end - 26), end), 26);
  })], 9);
  const macdHistogram = macdLine - signalLine;
  const band = quotes.slice(-20);
  const bollingerMiddle = mean(band);
  const atr14 = mean(trueRanges(quotes.slice(-15)));
  const directionalMoves = quotes.slice(-15).slice(1).map((x, i) => x - quotes.slice(-15)[i]);
  const adxProxy = Math.min(100, Math.abs(directionalMoves.reduce((a,b)=>a+b,0)) /
    Math.max(atr14 * 14, Number.EPSILON) * 100);
  const adx14 = adxProxy;
  const stochasticK = stochastic(quotes);
  const last = quotes[quotes.length - 1];
  const bullish = ema9 > ema21 && ema21 > ema50 && macdHistogram > 0 && last > bollingerMiddle && rsi14 >= 50 && rsi14 <= 72;
  const bearish = ema9 < ema21 && ema21 < ema50 && macdHistogram < 0 && last < bollingerMiddle && rsi14 <= 50 && rsi14 >= 28;
  if (!bullish && !bearish) return null;
  const confirmations = [
    bullish ? 'EMA 9/21/50 bullish alignment' : 'EMA 9/21/50 bearish alignment',
    bullish ? 'MACD histogram positive' : 'MACD histogram negative',
    bullish ? 'Price above Bollinger midline' : 'Price below Bollinger midline',
    'RSI momentum within non-extreme range',
  ];
  const score = Math.min(100, 55 + confirmations.length * 7 + (adx14 >= 20 ? 5 : 0));
  return {
    symbol, contractType: bullish ? 'CALL' : 'PUT', direction: bullish ? 'RISE' : 'FALL',
    score, qualified: score >= 80, generatedAt: now, entryPrice: last,
    indicators: { ema9, ema21, ema50, rsi14, macdHistogram, bollingerMiddle, atr14, adx14, stochasticK },
    confirmations, invalidation: 'Invalidate on EMA 9/21 crossover, opposing MACD histogram, or stale market data.',
    provider: 'technical-indicators', providerVersion: '1.0.0',
  };
}
