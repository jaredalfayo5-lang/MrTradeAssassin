import type { Market, Prediction } from '../types/deriv';
import type { AdaptiveReport } from './adaptiveEngine';

export interface StabilityMetrics {
  sameTypeStreak: number;
  confidenceStdDev: number;
  confidenceSlope: number;
  avgConfidence: number;
  samples: number;
  isStableRising: boolean;
}

export interface MarketScore {
  market: Market;
  bestConfidence: number;
  bestPrediction: Prediction | null;
  digitsCollected: number;
  stability: StabilityMetrics;
  quotes: number[];
  lastTickAt: number;
  isClean: boolean;
  adaptive: AdaptiveReport;
}

export type MarketDirection = 'Rise' | 'Fall' | 'Neutral';
export type MarketTrend = 'improving' | 'steady' | 'weakening';

export interface MarketRadarEntry {
  symbol: string;
  name: string;
  rank: number;
  strength: number;
  confidence: number;
  signalType: string | null;
  direction: MarketDirection;
  rsi: number | null;
  emaFast: number | null;
  emaSlow: number | null;
  momentum: number;
  trend: MarketTrend;
  qualifying: boolean;
  confirmed: boolean;
  clean: boolean;
  stableRising: boolean;
  digits: number;
  lastTickAt: number;
}

export interface RadarState {
  at: number;
  entries: MarketRadarEntry[];
  leader: MarketRadarEntry | null;
  bestQualifying: MarketRadarEntry | null;
  bestConfirmed: MarketRadarEntry | null;
  lastDataAt: number;
}

const EMA_FAST = 9;
const EMA_SLOW = 21;
const RSI_PERIOD = 14;
const DIRECTION_THRESHOLD = 0.00002;
const QUALIFY_MIN_CONFIDENCE = 60;
const QUALIFY_MIN_DIGITS = 50;

const ema = (values: number[], period: number): number | null => {
  if (values.length < period) return null;
  const multiplier = 2 / (period + 1);
  let current = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  for (let index = period; index < values.length; index++) {
    current = values[index] * multiplier + current * (1 - multiplier);
  }
  return current;
};

const rsi = (values: number[], period = RSI_PERIOD): number | null => {
  if (values.length < period + 1) return null;
  const window = values.slice(-(period + 1));
  let gain = 0;
  let loss = 0;
  for (let index = 1; index < window.length; index++) {
    const difference = window[index] - window[index - 1];
    if (difference > 0) gain += difference;
    else loss -= difference;
  }
  if (gain + loss === 0) return 50;
  const relativeStrength = gain / (loss || 1e-9);
  return 100 - 100 / (1 + relativeStrength);
};

const directionOf = (quotes: number[]) => {
  const emaFast = ema(quotes, EMA_FAST);
  const emaSlow = ema(quotes, EMA_SLOW);
  const momentum = quotes.length >= 11
    ? ((quotes[quotes.length - 1] - quotes[quotes.length - 11]) /
      (Math.abs(quotes[quotes.length - 11]) || 1)) * 100
    : 0;
  let direction: MarketDirection = 'Neutral';
  if (emaFast !== null && emaSlow !== null && emaSlow !== 0) {
    const relative = (emaFast - emaSlow) / Math.abs(emaSlow);
    if (relative > DIRECTION_THRESHOLD) direction = 'Rise';
    else if (relative < -DIRECTION_THRESHOLD) direction = 'Fall';
  }
  return { direction, emaFast, emaSlow, momentum };
};

const strengthOf = (score: MarketScore, aligned: boolean, rsiValue: number | null) => {
  let strength = 0.45 * score.bestConfidence + 0.2 * score.stability.avgConfidence;
  if (score.stability.isStableRising) strength += 14;
  if (score.isClean) strength += 6;
  if (score.adaptive.regime !== 'shifting' && score.adaptive.stance !== 'stand-aside') strength += 5;
  if (aligned) strength += 6;
  if (rsiValue !== null && rsiValue >= 25 && rsiValue <= 75) strength += 4;
  return Math.round(Math.max(0, Math.min(100, strength)));
};

export const buildRadarState = (scores: MarketScore[]): RadarState => {
  const entries = scores.map((score): MarketRadarEntry => {
    const { direction, emaFast, emaSlow, momentum } = directionOf(score.quotes);
    const rsiValue = rsi(score.quotes);
    const trend: MarketTrend = score.stability.confidenceSlope > 0.15
      ? 'improving'
      : score.stability.confidenceSlope < -0.15 ? 'weakening' : 'steady';
    const regimeOk = score.adaptive.regime !== 'shifting' && score.adaptive.stance !== 'stand-aside';
    const qualifying = !!score.bestPrediction &&
      score.bestConfidence >= QUALIFY_MIN_CONFIDENCE &&
      score.isClean &&
      score.digitsCollected >= QUALIFY_MIN_DIGITS &&
      regimeOk;
    const aligned = score.bestPrediction?.type === 'RISE'
      ? direction === 'Rise'
      : score.bestPrediction?.type === 'FALL' ? direction === 'Fall' : true;
    const rsiOk = rsiValue === null || (rsiValue >= 25 && rsiValue <= 75);
    const confirmed = qualifying && score.stability.isStableRising && aligned && rsiOk;
    return {
      symbol: score.market.symbol,
      name: score.market.name,
      rank: 0,
      strength: strengthOf(score, aligned, rsiValue),
      confidence: score.bestConfidence,
      signalType: score.bestPrediction?.type ?? null,
      direction,
      rsi: rsiValue,
      emaFast,
      emaSlow,
      momentum,
      trend,
      qualifying,
      confirmed,
      clean: score.isClean,
      stableRising: score.stability.isStableRising,
      digits: score.digitsCollected,
      lastTickAt: score.lastTickAt,
    };
  });
  entries.sort((left, right) => right.strength - left.strength);
  entries.forEach((entry, index) => { entry.rank = index + 1; });
  const leader = entries.find(entry => entry.digits >= 20) ?? null;
  const bestQualifying = entries.find(entry => entry.qualifying) ?? null;
  const bestConfirmed = entries.find(entry => entry.confirmed) ?? null;
  const lastDataAt = entries.reduce((latest, entry) => Math.max(latest, entry.lastTickAt), 0);
  return { at: Date.now(), entries, leader, bestQualifying, bestConfirmed, lastDataAt };
};
