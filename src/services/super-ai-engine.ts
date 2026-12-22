/**
 * Central Super AI market-data registry and prediction gateway.
 * Modules publish one initial history snapshot, then append each live tick.
 */
import { MIN_LIVE_TICKS, predictWithAI, setValidatedModels, type AIBotId, type AIPrediction } from '@/pages/assassin-super-bots/ai-prediction';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { requestAIReview } from '@/services/ai-intelligence-service';
export { getLatestAIReview } from '@/services/ai-intelligence-service';
import { analyzeAIMarket, evaluateAISignal, type AIBotFamily, type AIPredictionAnalysis, type AISignalDecision } from '@/services/ai-prediction-engine';
import { analyzeContractFamily, type ContractAnalysis, type ContractFamily } from '@/services/contract-intelligence-engine';
export { MIN_LIVE_TICKS };

const SUPABASE_FUNCTION_URL = 'https://calcoydizouivldqlvpn.supabase.co/functions/v1/live-forecast-recorder';
let modelLoadPromise: Promise<number> | null = null;
export async function loadValidatedSuperAIModels(): Promise<number> {
    if (!modelLoadPromise) {
        modelLoadPromise = fetch('/api/trained-models', { headers: { Accept: 'application/json' } })
            .then(async response => {
                if (!response.ok) throw new Error('Validated AI model registry is unavailable.');
                const payload = await response.json();
                return setValidatedModels(Array.isArray(payload?.models) ? payload.models : []);
            })
            .catch(error => { modelLoadPromise = null; throw error; });
    }
    return modelLoadPromise;
}

type MarketData = { quotes: number[]; decimals: number; updatedAt: number; lastTickAt: number; lastQuote: number };
const liveMarkets = new Map<string, MarketData>();
const recordedForecastKeys = new Set<string>();
const hybridAnalysisCache = new Map<string, { updatedAt: number; analysis: AIPredictionAnalysis }>();
const cleanDecimals = (value: number) => Math.max(0, Math.min(10, Number(value) || 0));
const validDecimals = (value: unknown): number | null =>
    Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 10 ? Number(value) : null;

function getActiveLoginId(): string {
    try { return localStorage.getItem('active_loginid') || ''; } catch { return ''; }
}

export function updateSuperAIMarketData(symbol: string, quotes: number[], decimals: number) {
    if (!symbol || !Array.isArray(quotes)) return;
    const clean = quotes.filter(Number.isFinite).slice(-5000);
    if (clean.length < 20) return;
    const previous = liveMarkets.get(symbol);
    const suppliedDecimals = validDecimals(decimals);
    if (previous && previous.updatedAt > Date.now() - 3000 && clean.length <= previous.quotes.length) {
        if (suppliedDecimals !== null) previous.decimals = suppliedDecimals;
        return;
    }
    liveMarkets.set(symbol, {
        quotes: clean,
        decimals: suppliedDecimals ?? previous?.decimals ?? cleanDecimals(decimals),
        updatedAt: Date.now(),
        lastTickAt: previous?.lastTickAt || 0,
        lastQuote: previous?.lastQuote ?? clean[clean.length - 1],
    });
}

export function appendSuperAITick(symbol: string, quote: number, decimals?: number, tickTime = Date.now()) {
    if (!symbol || !Number.isFinite(quote) || quote <= 0) return;
    const previous = liveMarkets.get(symbol);
    if (!previous) {
        liveMarkets.set(symbol, { quotes: [quote], decimals: decimals === undefined ? 2 : cleanDecimals(decimals), updatedAt: Date.now(), lastTickAt: tickTime, lastQuote: quote });
        return;
    }
    if (tickTime < previous.lastTickAt || (tickTime === previous.lastTickAt && quote === previous.lastQuote)) return;
    const quotes = previous.quotes;
    quotes.push(quote);
    if (quotes.length > 5000) quotes.shift();
    if (decimals !== undefined && validDecimals(decimals) !== null) previous.decimals = cleanDecimals(decimals);
    previous.updatedAt = Date.now();
    previous.lastTickAt = tickTime;
    previous.lastQuote = quote;
}

export function getSuperAIMarketData(symbol: string) {
    return liveMarkets.get(symbol) || null;
}

/** Combined technical + adaptive-regime analysis; advisory only. */
export function getSuperAIHybridAnalysis(symbol: string): AIPredictionAnalysis | null {
    const market = liveMarkets.get(symbol);
    if (!market) return null;
    return analyzeAIMarket(symbol, market.quotes, market.lastTickAt || market.updatedAt);
}

/** Independent contract-specific Deriv analysis; descriptive only, never a trade authorization. */
export function getSuperAIContractAnalysis(symbol: string, family: ContractFamily, barrier = 4): ContractAnalysis | null {
    const market = liveMarkets.get(symbol);
    if (!market) return null;
    return analyzeContractFamily(symbol, family, market.quotes, market.decimals, market.lastTickAt, Date.now(), barrier);
}

/** Return all four independent analyses for the selected live market. */
export function getAllSuperAIContractAnalyses(symbol: string, barrier = 4): Record<ContractFamily, ContractAnalysis | null> {
    return {
        'rise-fall': getSuperAIContractAnalysis(symbol, 'rise-fall', barrier),
        'over-under': getSuperAIContractAnalysis(symbol, 'over-under', barrier),
        'even-odd': getSuperAIContractAnalysis(symbol, 'even-odd', barrier),
        'matches-differs': getSuperAIContractAnalysis(symbol, 'matches-differs', barrier),
    };
}

export function getAISignalDecision(symbol: string, botId: AIBotId): AISignalDecision {
    const market = liveMarkets.get(symbol);
    if (!market || !market.lastTickAt) return evaluateAISignal(null, null, botId as AIBotFamily);
    const cachedAnalysis = hybridAnalysisCache.get(symbol);
    const marketIsStale = Date.now() - market.lastTickAt > 15_000;
    const needsRefresh = cachedAnalysis?.updatedAt !== market.updatedAt
        || (marketIsStale && cachedAnalysis?.analysis.status !== 'STALE');
    const analysis = !needsRefresh && cachedAnalysis
        ? cachedAnalysis.analysis
        : analyzeAIMarket(symbol, market.quotes, market.lastTickAt);
    if (needsRefresh) hybridAnalysisCache.set(symbol, { updatedAt: market.updatedAt, analysis });
    const prediction = !marketIsStale && market.quotes.length >= MIN_LIVE_TICKS
        ? predictWithAI(symbol, botId, market.quotes, market.decimals)
        : null;
    const decision = evaluateAISignal(analysis, prediction, botId as AIBotFamily);
    if (decision.status === 'SIGNAL' && prediction?.modelVersion && prediction.probabilities?.length) {
        requestAIReview({
            symbol, family: botId, modelVersion: prediction.modelVersion,
            validationAccuracy: prediction.validationAccuracy,
            validationBrier: prediction.validationBrier,
            probabilities: prediction.probabilities,
            regime: analysis.adaptive.regime,
            technicalDirection: analysis.direction,
            reasons: analysis.reasons,
            accountId: getActiveLoginId(),
        });
    }
    if (decision.status === 'SIGNAL' && prediction?.modelVersion && prediction.probabilities?.length) {
        const accessToken = OAuthTokenExchangeService.getAccessToken();
        const epoch = Math.floor(market.lastTickAt / 1000);
        const key = [symbol, botId, prediction.modelVersion, epoch, market.lastQuote].join(':');
        if (accessToken && !recordedForecastKeys.has(key)) {
            recordedForecastKeys.add(key);
            if (recordedForecastKeys.size > 2000) recordedForecastKeys.clear();
            void fetch(SUPABASE_FUNCTION_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
                body: JSON.stringify({
                    predictionKey: key, symbol, contractType: botId, modelVersion: prediction.modelVersion,
                    issuedEpoch: epoch, issueQuote: market.lastQuote, horizonTicks: 1,
                    decimals: market.decimals, predictedClass: prediction.predictedClass,
                    probabilities: prediction.probabilities,
                    accountId: getActiveLoginId(),
                }),
            }).then(response => { if (!response.ok) recordedForecastKeys.delete(key); })
              .catch(() => recordedForecastKeys.delete(key));
        }
    }
    return decision;
}

/** Backward-compatible name for existing bot/scanner imports. */
export const getHybridSignalDecision = getAISignalDecision;
export type HybridSignalDecision = AISignalDecision;

export function getHybridPrediction(symbol: string, botId: AIBotId): AIPrediction | null {
    return getAISignalDecision(symbol, botId).prediction as AIPrediction | null;
}

export function getHybridBestSignal(symbol: string) {
    const candidates = (['rise-fall', 'over-under', 'even-odd', 'matches-differs'] as AIBotId[])
        .map(botId => ({ botId, decision: getAISignalDecision(symbol, botId) }))
        .filter(item => item.decision.status === 'SIGNAL' && item.decision.prediction !== null)
        .sort((a, b) => (b.decision.prediction?.score || 0) - (a.decision.prediction?.score || 0));
    return candidates[0] || null;
}

export type { AIBotId, AIPrediction };
