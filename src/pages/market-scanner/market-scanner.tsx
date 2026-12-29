import { useCallback, useEffect, useRef, useState } from 'react';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import { api_base } from '@/external/bot-skeleton';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import { MarketSetup, MarketTick } from '@/services/market-scanner.service';
import { ContractAvailability, DigitTick, isMarketDataFresh, MarketCandle, TradeRecommendation } from '@/services/continuous-market-intelligence.service';
import { appendSuperAITick, getHybridSignalDecision, getSuperAIMarketData, loadValidatedSuperAIModels, MIN_LIVE_TICKS, updateSuperAIMarketData, type AIBotId } from '@/services/super-ai-engine';
import './market-scanner.scss';
import { derivPipSizeToDecimals } from '@/utils/deriv-price-precision';
import { analyzeTechnicalIndicators } from '@/services/technical-indicator-signal-provider';
import { publishAlphaBotMarketSnapshot } from '@/services/alpha-bot-market-state';

type ActiveSymbol = {
    // Current public API response fields.
    underlying_symbol?: string;
    underlying_symbol_name?: string;
    underlying_symbol_type?: string;
    symbol_type?: string;
    pip_size?: number;
    subgroup?: string;
    // Legacy fields are retained only as a compatibility fallback.
    symbol?: string;
    display_name?: string;
    market?: string;
    submarket?: string;
};

type ScannerSymbol = ActiveSymbol & { symbol: string; display_name: string };
type ScanDiagnostics = {
    discoveredMarkets: number; subscribedMarkets: number; failedMarkets: number; liveTicks: number;
    candleHistories: number; contractsChecked: number; qualifiedSetups: number;
    lastAnalysisAt: number | null; blocker: string;
};
const EMPTY_DIAGNOSTICS: ScanDiagnostics = {
    discoveredMarkets: 0, subscribedMarkets: 0, failedMarkets: 0, liveTicks: 0, candleHistories: 0,
    contractsChecked: 0, qualifiedSetups: 0, lastAnalysisAt: null,
    blocker: 'Automatic scanner is waiting for the Deriv market feed.',
};

const MAX_MARKETS = 20;
// Contract intelligence requires a full 5,000-tick sample; keep scanner history aligned.
const HISTORY_COUNT = 5000;

const getScannerSymbols = (symbols: ActiveSymbol[]): ScannerSymbol[] =>
    symbols
        .map(item => ({
            ...item,
            symbol: String(item.underlying_symbol || item.symbol || ''),
            display_name: String(item.underlying_symbol_name || item.display_name || item.underlying_symbol || item.symbol || ''),
        }))
        .filter(item => {
            const descriptor = [
                item.market,
                item.submarket,
                item.subgroup,
                item.underlying_symbol_type,
                item.symbol_type,
                item.symbol,
                item.display_name,
            ].join(' ').toLowerCase();
            return Boolean(item.symbol) && /synthetic|derived|volatility|random.?index|crash|boom|step.?index|jump.?index/.test(descriptor);
        })
        .filter((item, index, all) => all.findIndex(candidate => candidate.symbol === item.symbol) === index)
        .sort((a, b) => {
            const priority = (item: ScannerSymbol) => item.symbol === '1HZ100V' ? 0 : item.symbol.startsWith('1HZ') ? 1 : item.symbol === 'R_100' ? 2 : 3;
            return priority(a) - priority(b);
        })
        .slice(0, MAX_MARKETS);

type MarketScannerProps = { isPageActive?: boolean; onOpenScanner?: () => void; onCloseScanner?: () => void };

const MarketScanner = ({ isPageActive = false, onOpenScanner, onCloseScanner }: MarketScannerProps) => {
    const { connectionStatus } = useApiBase();
    const store = useStore();
    const proposalCurrency = store.client?.currency || 'USD';
    const [isScanning, setIsScanning] = useState(false);
    const [isStarting, setIsStarting] = useState(false);
    const [setups, setSetups] = useState<MarketSetup[]>([]);
    const [status, setStatus] = useState('Ready to scan Deriv synthetic markets.');
    const [error, setError] = useState('');
    const [lastUpdated, setLastUpdated] = useState<number | null>(null);
    const [recommendations, setRecommendations] = useState<TradeRecommendation[]>([]);
    const [diagnostics, setDiagnostics] = useState<ScanDiagnostics>(EMPTY_DIAGNOSTICS);
    const [voiceEnabled, setVoiceEnabled] = useState(false);
    const [voiceStatus, setVoiceStatus] = useState('Voice announcements are off.');
    const [assistantOpen, setAssistantOpen] = useState(false);
    const recommendationTimer = useRef<ReturnType<typeof setInterval> | null>(null);
    const spokenRecommendation = useRef<string>('');
    const recommendationRefreshRunning = useRef<number | null>(null);
    const contractAvailabilityCache = useRef<Map<string, { available: ContractAvailability[]; expiresAt: number }>>(new Map());
    const marketCandleCache = useRef<Map<string, { minute: MarketCandle[]; fifteen: MarketCandle[]; contracts: ContractAvailability[] }>>(new Map());
    const lastRecommendationAnalysis = useRef(0);
    const lastRankingUpdate = useRef(0);
    const subscriptionIds = useRef<string[]>([]);
    const messageSubscription = useRef<{ unsubscribe?: () => void } | null>(null);
    const tickWindows = useRef<Map<string, MarketTick[]>>(new Map());
    const digitTickWindows = useRef<Map<string, DigitTick[]>>(new Map());
    const session = useRef(0);
    const running = useRef(false);
    const liveTickCount = useRef(0);
    const lastLiveDiagnosticsUpdate = useRef(0);

    const releaseScannerSubscriptions = useCallback(() => {
        messageSubscription.current?.unsubscribe?.();
        messageSubscription.current = null;
        const ids = [...subscriptionIds.current];
        subscriptionIds.current = [];
        if (api_base.api) {
            ids.forEach(id => {
                try {
                    void api_base.api.forget(id);
                } catch (forgetError) {
                    console.warn('Market scanner subscription cleanup failed:', forgetError);
                }
            });
        }
    }, []);

    const stopScan = useCallback(() => {
        session.current += 1;
        running.current = false;
        setIsStarting(false);
        setIsScanning(false);
        releaseScannerSubscriptions();
        if (recommendationTimer.current) clearInterval(recommendationTimer.current);
        recommendationTimer.current = null;
        setRecommendations([]);
        setDiagnostics(current => ({ ...current, blocker: 'Scanner paused. Start it again to resume live analysis.' }));
        setStatus('Scanner paused. Existing DBot and chart subscriptions are left untouched.');
    }, [releaseScannerSubscriptions]);

    const startScan = useCallback(async () => {
        if (running.current) return;

        const api = api_base.api;
        if (!api) {
            setError('The Deriv connection is not ready yet. Wait for the account connection, then tap Start scanning again.');
            setStatus('Waiting for Deriv connection.');
            return;
        }

        const currentSession = ++session.current;
        running.current = true;
        setIsStarting(true);
        setIsScanning(true);
        tickWindows.current.clear();
        digitTickWindows.current.clear();
        marketCandleCache.current.clear();
        lastRecommendationAnalysis.current = 0;
        lastRankingUpdate.current = 0;
        releaseScannerSubscriptions();
        setSetups([]);
        setRecommendations([]);
        setDiagnostics({ ...EMPTY_DIAGNOSTICS, blocker: 'Loading available Deriv synthetic markets…' });
        liveTickCount.current = 0;
        lastLiveDiagnosticsUpdate.current = 0;
        spokenRecommendation.current = '';
        setError('');
        setStatus('Loading available synthetic markets…');
        void loadValidatedSuperAIModels().catch(modelError => {
            console.warn('Hybrid model registry is unavailable; scanner will remain advisory-only:', modelError);
        });

        try {
            const symbolsResponse = await doUntilDone(() => api.send({ active_symbols: 'brief' }), [], api_base);
            if (currentSession !== session.current) return;
            if (symbolsResponse?.error) {
                throw new Error(symbolsResponse.error.message || 'Unable to load active markets.');
            }

            const symbols = getScannerSymbols((symbolsResponse?.active_symbols || []) as ActiveSymbol[]);
            setDiagnostics(current => ({ ...current, discoveredMarkets: symbols.length, blocker: `Found ${symbols.length} eligible markets. Opening live tick streams…` }));
            if (symbols.length === 0) {
                throw new Error('Deriv returned no eligible synthetic markets. Check the connection and try again.');
            }

            // Create each window before subscribing so the first streamed ticks are not discarded.
            symbols.forEach(item => {
                tickWindows.current.set(String(item.symbol), []);
                digitTickWindows.current.set(String(item.symbol), []);
            });
            const updateRankings = () => {
                const now = Date.now();
                if (now - lastRankingUpdate.current < 1000) return;
                lastRankingUpdate.current = now;
                const currentSetups = symbols.map(item => {
                    const symbol = String(item.symbol);
                    const ticks = tickWindows.current.get(symbol) || [];
                    // The Hybrid Prediction Engine uses only approved registry models and live technical/regime confirmation.
                    // Live inference needs only the model feature window, not 2,050 fresh ticks.
                    if (ticks.length < MIN_LIVE_TICKS) return null;
                    const quotes = ticks.map(tick => tick.quote);
                    const decision = getHybridSignalDecision(symbol, 'rise-fall');
                    const prediction = decision.prediction || decision.advisory;
                    if (!prediction) return null;
                    const first = quotes[0] || 0;
                    const last = quotes[quotes.length - 1] || 0;
                    const returns = quotes.slice(1).map((value, index) => quotes[index] > 0 ? ((value - quotes[index]) / quotes[index]) * 100 : 0);
                    const meanReturn = returns.reduce((sum, value) => sum + value, 0) / Math.max(1, returns.length);
                    const volatilityPct = Math.sqrt(returns.reduce((sum, value) => sum + (value - meanReturn) ** 2, 0) / Math.max(1, returns.length));
                    return {
                        symbol, displayName: item.display_name || symbol, lastPrice: last,
                        changePct: first > 0 ? ((last - first) / first) * 100 : 0,
                        momentumPct: quotes.length > 10 && quotes[quotes.length - 10] > 0 ? ((last - quotes[quotes.length - 10]) / quotes[quotes.length - 10]) * 100 : 0,
                        volatilityPct,
                        trend: prediction.type === 'CALL' ? 'Bullish' as const : prediction.type === 'PUT' ? 'Bearish' as const : 'Sideways' as const,
                        score: prediction.score,
                        quality: prediction.score >= 75 ? 'High' as const : 'Moderate' as const,
                        signalStatus: decision.status === 'SIGNAL' && Boolean(decision.prediction) ? 'APPROVED' as const : 'WATCH_ONLY' as const,
                        samples: ticks.length,
                        updatedAt: ticks[ticks.length - 1]?.epoch * 1000 || now,
                    };
                }).filter((item): item is MarketSetup => item !== null);
                setSetups(currentSetups.sort((a, b) => b.score - a.score || Math.abs(b.changePct) - Math.abs(a.changePct)));
                setLastUpdated(Date.now());
            };


            const updateCachedCandlesFromTick = (symbol: string, quote: number, epoch: number) => {
                const cached = marketCandleCache.current.get(symbol);
                if (!cached) return;
                const update = (candles: MarketCandle[], seconds: number, limit: number) => {
                    const bucket = Math.floor(epoch / seconds) * seconds;
                    const last = candles[candles.length - 1];
                    if (last?.epoch === bucket) {
                        last.high = Math.max(last.high, quote);
                        last.low = Math.min(last.low, quote);
                        last.close = quote;
                    } else if (!last || bucket > last.epoch) {
                        candles.push({ epoch: bucket, open: quote, high: quote, low: quote, close: quote });
                    }
                    if (candles.length > limit) candles.splice(0, candles.length - limit);
                };
                update(cached.minute, 60, 1000);
                update(cached.fifteen, 900, 120);
            };

            const messageStream = api.onMessage?.();
            if (!messageStream?.subscribe) {
                throw new Error('The Deriv live tick stream is unavailable. Reconnect your account and retry.');
            }

            messageSubscription.current = messageStream.subscribe(({ data }: { data: any }) => {
                if (currentSession !== session.current || data?.msg_type !== 'tick' || !data.tick?.symbol) return;
                const symbol = String(data.tick.symbol);
                const current = tickWindows.current.get(symbol);
                if (!current) return;

                const quote = Number(data.tick.quote);
                const epoch = Number(data.tick.epoch);
                if (!Number.isFinite(quote) || !Number.isFinite(epoch)) return;

                current.push({ epoch, quote });
                if (current.length > HISTORY_COUNT) current.splice(0, current.length - HISTORY_COUNT);
                tickWindows.current.set(symbol, current);
                const knownPipSize = data.tick.pip_size ?? symbols.find(item => String(item.symbol) === symbol)?.pip_size;
                const decimals = knownPipSize !== undefined ? derivPipSizeToDecimals(knownPipSize) : getSuperAIMarketData(symbol)?.decimals;
                appendSuperAITick(symbol, quote, decimals, epoch * 1000);
                const digitTicks = digitTickWindows.current.get(symbol) || [];
                const symbolInfo = symbols.find(item => String(item.symbol) === symbol);
                const pipSize = Number(data.tick.pip_size ?? symbolInfo?.pip_size ?? 2);
                digitTicks.push({ quote, pipSize, epoch });
                if (digitTicks.length > HISTORY_COUNT) digitTicks.splice(0, digitTicks.length - HISTORY_COUNT);
                digitTickWindows.current.set(symbol, digitTicks);
                liveTickCount.current += 1;
                const diagnosticsNow = Date.now();
                if (diagnosticsNow - lastLiveDiagnosticsUpdate.current >= 1000) {
                    lastLiveDiagnosticsUpdate.current = diagnosticsNow;
                    setDiagnostics(current => ({ ...current, liveTicks: liveTickCount.current }));
                }
                updateCachedCandlesFromTick(symbol, quote, epoch);
                updateRankings();
            });

            setStatus(`Connecting to ${symbols.length} synthetic markets…`);
            let successfulSubscriptions = 0;

            // Subscribe to every selected market concurrently. Sequential requests
            // made startup latency grow with the number of markets.
            const subscriptionResults = await Promise.allSettled(symbols.map(async item => {
                if (currentSession !== session.current) return;
                const symbol = String(item.symbol);
                const response = await doUntilDone(() => api.send({
                    ticks_history: symbol,
                    count: HISTORY_COUNT,
                    end: 'latest',
                    style: 'ticks',
                    subscribe: 1,
                }), [], api_base);
                if (currentSession !== session.current) {
                    const lateId = response?.subscription?.id;
                    if (lateId) void api.forget(lateId);
                    return;
                }
                if (response?.error) throw new Error(response.error.message || 'History request failed.');
                const history = response?.history;
                const prices = Array.isArray(history?.prices) ? history.prices : [];
                const times = Array.isArray(history?.times) ? history.times : [];
                const historicalTicks = prices.map((quote: number, index: number) => ({ quote: Number(quote), epoch: Number(times[index]) }))
                    .filter((tick: MarketTick) => Number.isFinite(tick.quote) && Number.isFinite(tick.epoch));
                const pipSize = Number(response?.pip_size ?? item.pip_size ?? 2);
                const liveDigitTicks = digitTickWindows.current.get(symbol) || [];
                const historicalDigitTicks = prices.map((quote: number, index: number) => ({ quote: Number(quote), pipSize, epoch: Number(times[index]) }));
                const mergedDigitTicks = new Map<number, DigitTick>();
                [...historicalDigitTicks, ...liveDigitTicks].forEach(tick => { if (Number.isFinite(tick.epoch)) mergedDigitTicks.set(Number(tick.epoch), tick); });
                digitTickWindows.current.set([...mergedDigitTicks.values()].sort((a, b) => Number(a.epoch) - Number(b.epoch)).slice(-HISTORY_COUNT));
                const liveTicks = tickWindows.current.get(symbol) || [];
                const merged = new Map<number, MarketTick>();
                [...historicalTicks, ...liveTicks].forEach(tick => merged.set(tick.epoch, tick));
                const mergedTicks = [...merged.values()].sort((a, b) => a.epoch - b.epoch).slice(-HISTORY_COUNT);
                tickWindows.current.set(symbol, mergedTicks);
                updateSuperAIMarketData(symbol, mergedTicks.map(tick => tick.quote), derivPipSizeToDecimals(pipSize));
                const subscriptionId = response?.subscription?.id;
                if (subscriptionId) {
                    subscriptionIds.current.push(String(subscriptionId));
                    successfulSubscriptions++;
                }
            }));
            const failedSubscriptions = subscriptionResults.filter(result => result.status === 'rejected').length;
            subscriptionResults.forEach((result, index) => {
                if (result.status === 'rejected') console.warn(`Market scanner could not subscribe to ${symbols[index]?.symbol}:`, result.reason);
            });
            setDiagnostics(current => ({ ...current, subscribedMarkets: successfulSubscriptions, failedMarkets: failedSubscriptions,
                blocker: `Live stream active on ${successfulSubscriptions} markets; ${failedSubscriptions} subscription failures. Loading indicator history and checking contracts…` }));

            if (currentSession !== session.current) return;
            updateRankings();
            if (successfulSubscriptions === 0) {
                throw new Error('No market tick subscriptions were accepted. Check your Deriv connection and try again.');
            }


            const refreshRecommendations = async () => {
                if (currentSession !== session.current || recommendationRefreshRunning.current === currentSession) return;
                recommendationRefreshRunning.current = currentSession;
                const nextRecommendations: TradeRecommendation[] = [];
                const hybridBlockers: string[] = [];
                for (const item of symbols) {
                    if (currentSession !== session.current) break;
                    try {
                        const symbol = String(item.symbol);
                        const cachedContracts = contractAvailabilityCache.current.get(symbol);
                        const contractsPromise = cachedContracts && cachedContracts.expiresAt > Date.now()
                            ? Promise.resolve({ contracts_for: { available: cachedContracts.available } })
                            : doUntilDone(() => api.send({ contracts_for: symbol }), [], api_base);
                        const candleCache = marketCandleCache.current.get(symbol);
                        const responses = await Promise.all([
                            candleCache ? Promise.resolve({ candles: candleCache.minute }) : doUntilDone(() => api.send({ ticks_history: symbol, count: 500, end: 'latest', style: 'candles', granularity: 60 }), [], api_base),
                            candleCache ? Promise.resolve({ candles: candleCache.fifteen }) : doUntilDone(() => api.send({ ticks_history: symbol, count: 120, end: 'latest', style: 'candles', granularity: 900 }), [], api_base),
                            contractsPromise,
                        ]);
                        const [oneMinuteResponse, fifteenMinuteResponse, contractsResponse] = responses;
                        if (oneMinuteResponse?.error || fifteenMinuteResponse?.error || contractsResponse?.error) continue;
                        const contractData = (contractsResponse?.contracts_for?.available || contractsResponse?.available || []) as ContractAvailability[];
                        if (!cachedContracts || cachedContracts.expiresAt <= Date.now()) {
                            contractAvailabilityCache.current.set(symbol, { available: contractData, expiresAt: Date.now() + 10 * 60_000 });
                        }
                        const toCandles = (items: any[]): MarketCandle[] => (Array.isArray(items) ? items : []).map(candle => ({
                            epoch: Number(candle.epoch), open: Number(candle.open), high: Number(candle.high),
                            low: Number(candle.low), close: Number(candle.close),
                        }));
                        const minuteCandles = candleCache?.minute || toCandles(oneMinuteResponse?.candles);
                        const fifteenCandles = candleCache?.fifteen || toCandles(fifteenMinuteResponse?.candles);
                        if (!candleCache) marketCandleCache.current.set(symbol, { minute: minuteCandles, fifteen: fifteenCandles, contracts: contractData });
                        const readyCandleHistories = [...marketCandleCache.current.values()]
                            .filter(cache => cache.minute.length >= 60 && cache.fifteen.length >= 55).length;
                        const checkedContractMarkets = marketCandleCache.current.size;
                        setDiagnostics(current => ({ ...current,
                            candleHistories: readyCandleHistories,
                            contractsChecked: checkedContractMarkets,
                            blocker: 'Hybrid Prediction Engine is validating live ticks and Deriv contract availability…',
                        }));
                        const liveTicks = tickWindows.current.get(symbol) || [];
                        if (liveTicks.length < MIN_LIVE_TICKS) continue;
                        const quotes = liveTicks.map(tick => tick.quote);
                        const modelFamilies: [AIBotId, string][] = [
                            ['rise-fall', 'RISE_FALL'], ['over-under', 'OVER_UNDER'],
                            ['even-odd', 'EVEN_ODD'], ['matches-differs', 'MATCHES_DIFFERS'],
                        ];
                        for (const [botId, family] of modelFamilies) {
                            const decision = getHybridSignalDecision(symbol, botId);
                            if (decision.status !== 'SIGNAL' || !decision.prediction) {
                                hybridBlockers.push(decision.reason);
                                // Independent deterministic indicator provider. Its heuristic
                                // score is advisory only; it is not a calibrated win probability
                                // and cannot authorize purchases or bypass server model gates.
                                if (botId === 'rise-fall') {
                                    const indicatorSignal = analyzeTechnicalIndicators(
                                        symbol, quotes, Date.now(),
                                        tickWindows.current.get(symbol)?.slice(-1)[0]?.epoch
                                            ? tickWindows.current.get(symbol)!.slice(-1)[0].epoch * 1000
                                            : 0,
                                    );
                                    if (indicatorSignal && contractData.some(contract => contract.contract_type === indicatorSignal.contractType)) {
                                        nextRecommendations.push({
                                            symbol,
                                            displayName: item.display_name || symbol,
                                            direction: indicatorSignal.direction,
                                            strategy: 'TREND',
                                            qualified: false,
                                            contractType: indicatorSignal.contractType,
                                            duration: 1,
                                            durationUnit: 't',
                                            score: indicatorSignal.score,
                                            quality: 'MODERATE',
                                            entryPrice: indicatorSignal.entryPrice,
                                            generatedAt: indicatorSignal.generatedAt,
                                            confirmations: [
                                                'Independent Technical Indicator Mode — advisory candidate only',
                                                ...indicatorSignal.confirmations,
                                                'Heuristic score is not a calibrated probability; automated execution remains gated.',
                                            ],
                                            invalidation: indicatorSignal.invalidation,
                                            entryExplanation: 'Technical indicator confluence from EMA, RSI, MACD and Bollinger midline. This is not an approved model signal.',
                                        });
                                    }
                                }
                                continue;
                            }
                            const prediction = decision.prediction;
                            const contractType = prediction.type;
                            if (!contractData.some(contract => contract.contract_type === contractType)) continue;
                            nextRecommendations.push({
                                symbol,
                                displayName: item.display_name || symbol,
                                direction: contractType === 'CALL' ? 'RISE' : contractType === 'PUT' ? 'FALL' : 'OVER',
                                strategy: family === 'RISE_FALL' ? 'TREND' : 'DIGIT_OVER',
                                qualified: true,
                                barrier: prediction.barrier,
                                contractType,
                                duration: 1,
                                durationUnit: 't',
                                score: prediction.score,
                                quality: prediction.score >= 75 ? 'HIGH' : 'MODERATE',
                                entryPrice: quotes[quotes.length - 1],
                                generatedAt: Date.now(),
                                confirmations: [
                                    'Signal authorized exclusively by the Hybrid Prediction Engine',
                                    'Adaptive regime: ' + (decision.analysis?.adaptive.regime || 'UNKNOWN'),
                                    'Technical direction: ' + (decision.analysis?.direction || 'NEUTRAL'),
                                    'Chronological holdout accuracy: ' + (prediction.validationAccuracy * 100).toFixed(1) + '%',
                                    'Holdout Brier score: ' + prediction.validationBrier.toFixed(4),
                                    'Deriv confirms this contract type is available',
                                    prediction.detail,
                                ],
                                invalidation: 'Invalidate when a fresh model evaluation no longer produces this contract or the Deriv market feed becomes stale.',
                                entryExplanation: prediction.detail + ' This model score is not a guaranteed win probability.',
                            });
                        }
                    } catch (analysisError) {
                        console.warn('AI market analysis unavailable for ' + item.symbol + ':', analysisError);
                    }
                }
                if (currentSession === session.current) {
                    const ranked = nextRecommendations.sort((a, b) => b.score - a.score || b.generatedAt - a.generatedAt);
                    const historyReady = [...marketCandleCache.current.values()].filter(cache => cache.minute.length >= 60 && cache.fifteen.length >= 55).length;
                    const contractsReady = [...marketCandleCache.current.values()].filter(cache => cache.contracts.some(contract => ['CALL', 'PUT', 'DIGITOVER'].includes(String(contract.contract_type)))).length;
                    const liveReady = [...tickWindows.current.values()].filter(ticks => ticks.length >= 20).length;
                    const qualifiedCount = ranked.filter(item => item.qualified !== false).length;
                    const watchCount = ranked.length - qualifiedCount;
                    const hybridBlocker = [...new Set(hybridBlockers)].find(Boolean);
                    const blocker = qualifiedCount > 0
                        ? `${qualifiedCount} qualified recommendation(s) found${watchCount ? ` plus ${watchCount} watch candidate(s)` : ''}. Live ticks will continue to confirm or invalidate them.`
                        : watchCount > 0
                            ? `${watchCount} technical watch candidate(s) found, but no approved model has validated them. They are WATCH ONLY, not entry signals.`
                        : historyReady < symbols.length
                            ? `Waiting for complete candle history: ${historyReady}/${symbols.length} markets have enough 1m and 15m candles.`
                            : contractsReady === 0
                                ? 'Deriv has not confirmed a matching CALL/PUT or DIGITOVER contract for the monitored markets.'
                                : liveReady < symbols.length
                                    ? `Collecting live confirmation: ${liveReady}/${symbols.length} markets have at least 20 recent ticks.`
                                    : hybridBlocker
                                        ? `Hybrid Prediction Engine: ${hybridBlocker}`
                                        : 'Hybrid Prediction Engine is monitoring. No qualified signal is available yet.';
                    setRecommendations(ranked);
                    setDiagnostics(current => ({ ...current, liveTicks: liveTickCount.current, candleHistories: historyReady,
                        qualifiedSetups: qualifiedCount, lastAnalysisAt: Date.now(), blocker }));
                }
                if (recommendationRefreshRunning.current === currentSession) recommendationRefreshRunning.current = null;
            };
            void refreshRecommendations();
            if (currentSession !== session.current) return;
            if (recommendationTimer.current) clearInterval(recommendationTimer.current);
            recommendationTimer.current = setInterval(() => {
                const now = Date.now();
                // Expire displayed recommendations and rankings promptly if a market feed
                // stops delivering ticks, even while a longer analysis cycle is in progress.
                setRecommendations(current => current.filter(item => {
                    const market = getSuperAIMarketData(item.symbol);
                    return Boolean(market && isMarketDataFresh(market.lastTickAt, now));
                }));
                setSetups(current => current.filter(item => isMarketDataFresh(item.updatedAt, now)));
                void refreshRecommendations();
            }, 1_000);

            setStatus(`Live analysis active across ${successfulSubscriptions} of ${symbols.length} synthetic markets. Recommendations require multi-timeframe and live-tick confirmation.`);
        } catch (scanError) {
            if (currentSession !== session.current) return;
            running.current = false;
            setIsScanning(false);
            const apiError = scanError as { message?: string; error?: { message?: string }; name?: string };
            setError(apiError?.error?.message || apiError?.message || 'Market scanner failed to start. Check the Deriv connection and retry.');
            setStatus('Scanner could not start. Correct the connection issue and retry.');
            releaseScannerSubscriptions();
        } finally {
            if (currentSession === session.current) setIsStarting(false);
        }
    }, [releaseScannerSubscriptions, proposalCurrency]);

    useEffect(() => {
        if (connectionStatus === CONNECTION_STATUS.OPENED && api_base.api && !running.current) {
            void startScan();
        } else if (connectionStatus !== CONNECTION_STATUS.OPENED && running.current) {
            stopScan();
            setStatus('Deriv feed disconnected. Automatic scanning will resume when the shared connection reopens.');
            setDiagnostics(current => ({ ...current, blocker: 'Deriv feed disconnected. Waiting for automatic reconnection.' }));
        }
    }, [connectionStatus, startScan, stopScan]);

    useEffect(() => {
        publishAlphaBotMarketSnapshot({
            isScanning,
            isStarting,
            recommendations,
            diagnostics,
            updatedAt: Date.now(),
        });
    }, [isScanning, isStarting, recommendations, diagnostics]);

    useEffect(() => () => {
        session.current += 1;
        running.current = false;
        releaseScannerSubscriptions();
        if (recommendationTimer.current) clearInterval(recommendationTimer.current);
        recommendationTimer.current = null;
    }, [releaseScannerSubscriptions]);


    useEffect(() => {
        if (recommendations.length === 0) {
            spokenRecommendation.current = '';
            if (voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
            return;
        }
        if (!voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
        const best = recommendations.find(item => item.qualified !== false);
        if (!best) {
            spokenRecommendation.current = '';
            setVoiceStatus('Watch candidates are visible, but only qualified recommendations are announced.');
            return;
        }
        const signature = [best.symbol, best.contractType, best.direction].join(':');
        if (spokenRecommendation.current === signature) return;

        let disposed = false;
        const announceWhenVoiceIsReady = () => {
            if (disposed || spokenRecommendation.current === signature) return;
            const voices = window.speechSynthesis.getVoices();
            const femaleVoice = voices.find(voice =>
                /^en([_-]|$)/i.test(voice.lang) && /female|samantha|victoria|zira|karen|moira|tessa|susan|aria|jenny|ava|serena/i.test(voice.name)
            );
            if (!femaleVoice) {
                setVoiceStatus('Waiting for an identifiable female English voice on this device. The recommendation remains visible; no other voice will be substituted.');
                return;
            }
            const utterance = new SpeechSynthesisUtterance(
                'Qualified market recommendation. ' + best.displayName + '. Contract type ' + best.contractType +
                '. Direction ' + best.direction + '. Contract duration ' + best.duration + (best.durationUnit === 't' ? ' tick.' : ' minutes.') +
                (best.strategy === 'DIGIT_OVER' ? '. Barrier ' + best.barrier + '. ' + (best.entryExplanation || '') :
                    '. RSI ' + best.indicators!.rsi14.toFixed(1) + '. ADX ' + best.indicators!.adx14.toFixed(1) +
                    '. MACD momentum ' + best.indicators!.macdHistogram.toPrecision(4) + '. ' + (best.entryExplanation || '')) + '. ' + best.invalidation +
                ' Analysis score ' + best.score + ' out of 100. This is not a guarantee. Review risk before trading.'
            );
            utterance.lang = 'en-GB';
            utterance.rate = 0.94;
            utterance.pitch = 1.08;
            utterance.voice = femaleVoice;
            spokenRecommendation.current = signature;
            window.speechSynthesis.cancel();
            window.speechSynthesis.speak(utterance);
            setVoiceStatus('Female English voice active.');
        };

        announceWhenVoiceIsReady();
        window.speechSynthesis.addEventListener('voiceschanged', announceWhenVoiceIsReady);
        return () => {
            disposed = true;
            window.speechSynthesis.removeEventListener('voiceschanged', announceWhenVoiceIsReady);
        };
    }, [recommendations, voiceEnabled]);

    const toggleVoice = () => {
        if (!('speechSynthesis' in window)) {
            setVoiceStatus('Speech is not supported by this browser.');
            return;
        }
        if (voiceEnabled) {
            window.speechSynthesis.cancel();
            setVoiceEnabled(false);
            setVoiceStatus('Voice announcements are off.');
        } else {
            setVoiceEnabled(true);
            setVoiceStatus('Female English announcements enabled. Waiting for a qualified market and contract recommendation.');
        }
    };

    const rankedSetups = setups;
    const updatedLabel = lastUpdated ? new Date(lastUpdated).toLocaleTimeString() : '—';
    const renderFloatingAssistant = () => (
        <div className='market-scanner__floating-root'>
            {assistantOpen && <aside className='market-scanner__floating-panel' aria-label='AI Market Assistant'>
                <header><div><strong>MrTradeAssassin AI</strong><small>{isScanning ? 'Automatic market scan is live' : status}</small></div><button type='button' onClick={() => setAssistantOpen(false)} aria-label='Close assistant'>×</button></header>
                <div className='market-scanner__floating-status'><span className={isScanning ? 'is-live' : ''}>{isStarting ? 'CONNECTING' : isScanning ? 'SCANNING' : 'WAITING'}</span><span>{diagnostics.subscribedMarkets}/{diagnostics.discoveredMarkets} markets · {diagnostics.liveTicks.toLocaleString()} ticks</span></div>
                {recommendations.length ? recommendations.slice(0, 4).map(item => <article key={item.symbol + item.contractType}>
                    <strong>{item.displayName}</strong><small>{item.symbol}</small>
                    <b>{item.qualified === false ? 'WATCH · ' : ''}{item.strategy === 'DIGIT_OVER' ? 'OVER ' + item.barrier : item.contractType + ' · ' + item.direction} · {item.duration}{item.durationUnit}</b>
                    <p>{item.entryExplanation || item.invalidation}</p>
                </article>) : <p className='market-scanner__floating-empty'>{diagnostics.blocker}</p>}
                <div className='market-scanner__floating-actions'>
                    <button type='button' onClick={toggleVoice}>{voiceEnabled ? 'Turn voice off' : 'Enable female English voice'}</button>
                    <button type='button' onClick={() => { setAssistantOpen(false); onOpenScanner?.(); }}>Open full scanner</button>
                </div>
            </aside>}
            <button type='button' className='market-scanner__floating-button' onClick={() => setAssistantOpen(open => !open)} aria-label='Open AI Market Assistant' aria-expanded={assistantOpen}>
                <span className={isScanning ? 'market-scanner__floating-pulse is-live' : 'market-scanner__floating-pulse'} /><strong>AI</strong>
            </button>
        </div>
    );

    if (!isPageActive) return renderFloatingAssistant();

    return (
        <>
        {renderFloatingAssistant()}
        <section className='market-scanner'>
            <header className='market-scanner__header'>
                <div className='market-scanner__intro'>
                    <p className='market-scanner__eyebrow'>TRADE ASSASSIN INTELLIGENCE</p>
                    <h2>AI Market Scanner 2.0</h2>
                    <p className='market-scanner__subtitle'>Live synthetic-market monitoring with signal-authority checks, market-feed freshness expiry, multi-timeframe context and contract validation. Approved signals only; WATCH candidates remain non-executable.</p>
                </div>
                <div className='market-scanner__actions'>
                    {isScanning ? (
                        <button className='market-scanner__button market-scanner__button--stop' onClick={stopScan} type='button'>Pause automatic scan</button>
                    ) : (
                        <button className='market-scanner__button market-scanner__button--primary' onClick={startScan} type='button' disabled={isStarting}>
                            {isStarting ? 'Connecting…' : 'Resume automatic scan'}
                        </button>
                    )}
                    <button className='market-scanner__voice-button' onClick={onCloseScanner} type='button'>Back to dashboard</button>
                </div>
            </header>

            <div className='market-scanner__notice'>
                <strong>READ-ONLY INTELLIGENCE</strong>
                <span>This scanner does not buy, sell, change account settings or control DBot. Scores are heuristic market descriptors, not probabilities or guaranteed predictions.</span>
            </div>

            <div className='market-scanner__metrics'>
                <div><span>Markets monitored</span><strong>{diagnostics.subscribedMarkets}/{diagnostics.discoveredMarkets || 0}</strong></div>
                <div><span>Top setup score</span><strong>{rankedSetups[0]?.score ?? '—'}{rankedSetups.length ? '/100' : ''}</strong></div>
                <div><span>Scanner status</span><strong className={isScanning ? 'is-live' : ''}>{isStarting ? 'STARTING' : isScanning ? 'AUTO LIVE' : 'PAUSED'}</strong></div>
                <div><span>Last update</span><strong>{updatedLabel}</strong></div>
            </div>


            <section className='market-scanner__diagnostics' aria-label='Live scanner diagnostics'>
                <div><span>Markets found</span><strong>{diagnostics.discoveredMarkets || '—'}</strong></div>
                <div><span>Live streams</span><strong>{diagnostics.subscribedMarkets}/{diagnostics.discoveredMarkets || 0}</strong></div>
                <div><span>Live ticks received</span><strong>{diagnostics.liveTicks.toLocaleString()}</strong></div>
                <div><span>History ready</span><strong>{diagnostics.candleHistories}/{diagnostics.discoveredMarkets || 0}</strong></div>
                <div><span>Contracts checked</span><strong>{diagnostics.contractsChecked}</strong></div>
                <div><span>Stream failures</span><strong>{diagnostics.failedMarkets}</strong></div>
            </section>

            <section className='market-scanner__recommendations' aria-live='polite'>
                <div className='market-scanner__recommendations-heading'>
                    <div><h3>Continuous AI recommendations</h3><p>All contract recommendations originate exclusively from the Hybrid Prediction Engine; live ticks are re-evaluated every second.</p></div>
                    <button type='button' className='market-scanner__voice-button' onClick={toggleVoice}>{voiceEnabled ? 'Disable voice' : 'Enable female English voice'}</button>
                </div>
                <p className='market-scanner__voice-status'>{voiceStatus}</p>
                {recommendations.length ? recommendations.map(item => (
                    <article className='market-scanner__recommendation' key={item.symbol + ':' + item.contractType}>
                        <div className='market-scanner__recommendation-main'><strong>{item.displayName}</strong><span>{item.symbol}</span></div>
                        <div className='market-scanner__recommendation-tags'><b>{item.strategy === 'DIGIT_OVER' ? `DIGIT OVER ${item.barrier}` : `${item.contractType} · ${item.direction}`}</b><b>{item.duration}{item.durationUnit}</b><b>{item.qualified === false ? 'WATCH ONLY' : 'QUALIFIED'} · {item.score}/100</b></div>
                        {item.strategy === 'DIGIT_OVER' && item.digitStats ? <p>Observed Over {item.barrier} frequency: {(item.digitStats.observedRate * 100).toFixed(1)}% from {item.digitStats.sampleSize} ticks · 95% lower bound {(item.digitStats.confidenceLower * 100).toFixed(1)}% · current proposal break-even {(item.digitStats.breakEvenRate * 100).toFixed(1)}%.</p> : item.indicators ? <p>Entry reference: {item.entryPrice} · EMA 9/21/50: {item.indicators.ema9.toFixed(3)} / {item.indicators.ema21.toFixed(3)} / {item.indicators.ema50.toFixed(3)} · RSI {item.indicators.rsi14.toFixed(1)} · MACD histogram {item.indicators.macdHistogram.toPrecision(4)} · Bollinger middle {item.indicators.bollingerMiddle.toFixed(3)} · ATR {item.indicators.atr14.toPrecision(4)} · ADX {item.indicators.adx14.toFixed(1)} · Stochastic {item.indicators.stochasticK.toFixed(1)}</p> : null}
                        {item.entryExplanation && <p><strong>Entry explanation:</strong> {item.entryExplanation}</p>}
                        <small>{item.confirmations.join(' · ')}</small><small>Invalidation: {item.invalidation}</small>
                    </article>
                )) : <div className='market-scanner__recommendation-empty'><strong>{isScanning ? 'Analysis is running — no unconfirmed signal will be promoted.' : 'No live analysis is running.'}</strong><p>{diagnostics.blocker}</p>{diagnostics.lastAnalysisAt && <small>Last full analysis: {new Date(diagnostics.lastAnalysisAt).toLocaleTimeString()} · {diagnostics.qualifiedSetups} qualified setups.</small>}</div>}
            </section>

            <div className='market-scanner__panel'>
                <div className='market-scanner__panel-heading'>
                    <div><h3>Market opportunity ranking</h3><p>Ranked by live market context. WATCH ONLY candidates are descriptive and cannot authorize a trade; only an approved Hybrid Engine model can qualify a signal.</p></div>
                    <span>{rankedSetups.length} / {MAX_MARKETS} markets</span>
                </div>
                {error && <div className='market-scanner__error' role='alert'>{error}</div>}
                {rankedSetups.length > 0 ? (
                    <div className='market-scanner__table-wrap'>
                        <table className='market-scanner__table'>
                            <thead><tr><th>Market</th><th>Trend</th><th>Change</th><th>Momentum</th><th>Tick volatility</th><th>Score</th><th>Signal authority</th></tr></thead>
                            <tbody>
                                {rankedSetups.map(item => (
                                    <tr key={item.symbol}>
                                        <td><strong>{item.displayName}</strong><small>{item.symbol} · {item.samples} ticks</small></td>
                                        <td><span className={`market-scanner__trend market-scanner__trend--${item.trend.toLowerCase()}`}>{item.trend}</span></td>
                                        <td className={item.changePct >= 0 ? 'positive' : 'negative'}>{item.changePct >= 0 ? '+' : ''}{item.changePct.toFixed(3)}%</td>
                                        <td>{item.momentumPct >= 0 ? '+' : ''}{item.momentumPct.toFixed(3)}%</td>
                                        <td>{item.volatilityPct.toFixed(4)}%</td>
                                        <td><strong>{item.score}/100</strong></td>
                                        <td><span className={`market-scanner__quality market-scanner__quality--${item.signalStatus === 'APPROVED' ? 'high' : 'moderate'}`}>{item.signalStatus === 'APPROVED' ? 'APPROVED MODEL' : 'WATCH ONLY'}</span></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <div className='market-scanner__empty'>
                        <div className='market-scanner__pulse' />
                        <strong>{isScanning ? 'Collecting live market samples' : 'Automatic scanner is waiting'}</strong>
                        <p>{isScanning ? 'The scanner is collecting live ticks and validating the available contracts.' : 'The scanner will resume automatically when the Deriv feed reconnects.'}</p>
                    </div>
                )}
                <div className='market-scanner__status' role='status'>{status}</div>
            </div>
            <footer className='market-scanner__footer'>Analysis window: up to {HISTORY_COUNT} ticks per market · Updated {updatedLabel} · No execution permissions required.</footer>
        </section>
        </>
    );
};

export default MarketScanner;
