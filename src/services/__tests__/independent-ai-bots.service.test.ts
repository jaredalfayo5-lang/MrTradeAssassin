import { analyzeIndependentAIBots, INDEPENDENT_AI_BOT_COUNT, INDEPENDENT_AI_BOT_IDS } from '../independent-ai-bots.service';

const now = Date.now();
const quotes = Array.from({ length: 5000 }, (_, index) => 100 + index * 0.002 + Math.sin(index / 7) * 0.08);

describe('15 independent AI analysis specialists', () => {
    it('registers exactly fifteen unique independent strategies', () => {
        expect(INDEPENDENT_AI_BOT_COUNT).toBe(15);
        expect(new Set(INDEPENDENT_AI_BOT_IDS).size).toBe(15);
    });

    it('returns fifteen analysis-only results for a sufficiently sampled live market', () => {
        const results = analyzeIndependentAIBots('R_100', quotes, now, now);
        expect(results).toHaveLength(15);
        expect(results.every(result => result.status === 'READY')).toBe(true);
        expect(results.every(result => result.signalAuthority === false)).toBe(true);
        expect(results.every(result => result.symbol === 'R_100')).toBe(true);
    });

    it('withholds every assessment until 5,000 valid ticks are available', () => {
        const results = analyzeIndependentAIBots('frxEURUSD', quotes.slice(0, 4999), now, now);
        expect(results.every(result => result.status === 'WARMING_UP')).toBe(true);
        expect(results.every(result => result.score === null)).toBe(true);
    });

    it('suspends all specialists when the market feed is stale', () => {
        const results = analyzeIndependentAIBots('R_100', quotes, now - 20_000, now);
        expect(results.every(result => result.status === 'STALE')).toBe(true);
        expect(results.every(result => result.bias === 'UNAVAILABLE')).toBe(true);
    });

    it('detects a two-tick breakout beyond the prior range without including the breakout ticks in that range', () => {
        const breakoutQuotes = Array.from({ length: 5000 }, () => 100);
        breakoutQuotes[4998] = 101;
        breakoutQuotes[4999] = 102;
        const results = analyzeIndependentAIBots('R_100', breakoutQuotes, now, now);
        const breakout = results.find(result => result.id === 'breakout');
        expect(breakout?.bias).toBe('UP');
        expect(breakout?.metrics.breakoutPersistence).toBe(1);
    });

    it('does not label a flat market as an oversold stochastic setup', () => {
        const flat = analyzeIndependentAIBots('R_100', Array.from({ length: 5000 }, () => 100), now, now);
        const stochastic = flat.find(result => result.id === 'stochastic-cycle');
        expect(stochastic?.bias).toBe('NEUTRAL');
        expect(stochastic?.metrics.stochasticK).toBe(50);
    });

    it('keeps specialist calculations distinct rather than copying one shared score', () => {
        const results = analyzeIndependentAIBots('R_100', quotes, now, now);
        const metricKeys = results.map(result => Object.keys(result.metrics).sort().join(','));
        expect(new Set(metricKeys).size).toBeGreaterThan(10);
    });
});
