export interface MarketTick {
    epoch: number;
    quote: number;
}

export interface MarketSetup {
    symbol: string;
    displayName: string;
    lastPrice: number;
    changePct: number;
    momentumPct: number;
    volatilityPct: number;
    trend: 'Bullish' | 'Bearish' | 'Sideways';
    score: number;
    quality: 'High' | 'Moderate' | 'Low';
    /** Signal authority is separate from a descriptive market-quality score. */
    signalStatus?: 'APPROVED' | 'WATCH_ONLY';
    samples: number;
    updatedAt: number;
}

const calculateEma = (values: number[], period: number): number => {
    if (values.length === 0) return 0;
    const multiplier = 2 / (period + 1);
    return values.slice(1).reduce((ema, value) => value * multiplier + ema * (1 - multiplier), values[0]);
};

/**
 * Produces a descriptive, heuristic market snapshot from observed ticks.
 * This is market context, not a prediction or a trade recommendation.
 */
export const analyzeMarketWindow = (
    symbol: string,
    displayName: string,
    ticks: MarketTick[]
): MarketSetup | null => {
    const validTicks = ticks
        .filter(tick => Number.isFinite(tick.quote) && tick.quote > 0 && Number.isFinite(tick.epoch))
        .sort((a, b) => a.epoch - b.epoch)
        .slice(-120);

    if (validTicks.length < 20) return null;

    const prices = validTicks.map(tick => tick.quote);
    const first = prices[0];
    const last = prices[prices.length - 1];
    const changePct = ((last - first) / first) * 100;
    const split = Math.max(1, prices.length - 10);
    const previousPrice = prices[Math.max(0, split - 1)];
    const momentumPct = previousPrice > 0 ? ((last - previousPrice) / previousPrice) * 100 : 0;
    const returns = prices.slice(1).map((price, index) => ((price - prices[index]) / prices[index]) * 100);
    const meanReturn = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const variance = returns.reduce((sum, value) => sum + (value - meanReturn) ** 2, 0) / returns.length;
    const volatilityPct = Math.sqrt(variance);
    const fastEma = calculateEma(prices.slice(-Math.min(30, prices.length)), 9);
    const slowEma = calculateEma(prices.slice(-Math.min(60, prices.length)), 21);
    const trendSpreadPct = ((fastEma - slowEma) / last) * 100;
    const direction: MarketSetup['trend'] =
        trendSpreadPct > 0.002 && momentumPct > 0
            ? 'Bullish'
            : trendSpreadPct < -0.002 && momentumPct < 0
              ? 'Bearish'
              : 'Sideways';

    const directionalMoves = returns.filter(value => (direction === 'Bullish' ? value > 0 : direction === 'Bearish' ? value < 0 : false)).length;
    const directionalConsistency = direction === 'Sideways' ? 0 : directionalMoves / returns.length;
    const trendComponent = Math.min(30, Math.abs(trendSpreadPct) * 1200);
    const momentumComponent = Math.min(25, Math.abs(momentumPct) * 12);
    const consistencyComponent = directionalConsistency * 35;
    const activityComponent = Math.min(10, volatilityPct * 100);
    const score = Math.max(0, Math.min(100, Math.round(trendComponent + momentumComponent + consistencyComponent + activityComponent)));
    const quality: MarketSetup['quality'] = score >= 70 ? 'High' : score >= 45 ? 'Moderate' : 'Low';

    return {
        symbol,
        displayName,
        lastPrice: last,
        changePct,
        momentumPct,
        volatilityPct,
        trend: direction,
        score,
        quality,
        samples: validTicks.length,
        updatedAt: validTicks[validTicks.length - 1].epoch * 1000,
    };
};

export const rankMarketSetups = (setups: MarketSetup[]): MarketSetup[] =>
    [...setups].sort((a, b) => b.score - a.score || Math.abs(b.changePct) - Math.abs(a.changePct));
