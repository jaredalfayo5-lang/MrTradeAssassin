/**
 * Single Super AI Engine entry point and shared live-market registry.
 * Internal modules and trusted embedded tools must request predictions here.
 */
import { predictWithAI, type AIBotId, type AIPrediction } from '@/pages/assassin-super-bots/ai-prediction';

type MarketData = { quotes: number[]; decimals: number; updatedAt: number };
const liveMarkets = new Map<string, MarketData>();

export function updateSuperAIMarketData(symbol: string, quotes: number[], decimals: number) {
    if (!symbol || !Array.isArray(quotes)) return;
    const clean = quotes.filter(value => Number.isFinite(value)).slice(-5000);
    if (clean.length < 20) return;
    const previous = liveMarkets.get(symbol);
    if (previous && previous.quotes.length > clean.length && previous.updatedAt > Date.now() - 5000) return;
    liveMarkets.set(symbol, { quotes: clean, decimals: Math.max(0, Math.min(10, Number(decimals) || 0)), updatedAt: Date.now() });
}

export function getSuperAIMarketData(symbol: string) {
    return liveMarkets.get(symbol) || null;
}

export function getSuperAIPrediction(symbol: string, botId: AIBotId): AIPrediction | null {
    const market = liveMarkets.get(symbol);
    if (!market || market.quotes.length < 2050 || Date.now() - market.updatedAt > 15_000) return null;
    return predictWithAI(symbol, botId, market.quotes, market.decimals);
}

export function getSuperAIBestSignal(symbol: string) {
    const candidates = (['rise-fall', 'over-under', 'even-odd', 'matches-differs'] as AIBotId[])
        .map(botId => ({ botId, prediction: getSuperAIPrediction(symbol, botId) }))
        .filter((item): item is { botId: AIBotId; prediction: AIPrediction } => item.prediction !== null)
        .sort((a, b) => b.prediction.score - a.prediction.score);
    return candidates[0] || null;
}

export { predictWithAI };
export type { AIBotId, AIPrediction };
