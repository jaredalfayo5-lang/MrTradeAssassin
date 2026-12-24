import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import { isConfirmedDemoAccount } from '@/utils/account-helpers';
import { resetAccountTradeHistory, selectOpenAccountTrades } from '@/services/account-trade-scope.service';
import { appendSuperAITick, getHybridPrediction, loadValidatedSuperAIModels, updateSuperAIMarketData } from '@/services/super-ai-engine';
import type { IndependentContractAssessment } from '@/services/independent-ai-bot-contract-analysis.service';
import { getIndependentBotContractAssignment, isContractAllowedForIndependentBot } from '@/services/independent-ai-bot-contract-assignments.service';
import { getIndependentContractValidation, isIndependentContractEvidenceEligible, type IndependentContractValidationSummary } from '@/services/independent-ai-contract-forward-validation.service';

export type AssassinBotId = 'over-under' | 'even-odd' | 'matches-differs' | 'rise-fall';
export type ContractType = 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD' | 'DIGITMATCH' | 'DIGITDIFF' | 'CALL' | 'PUT';
export type Market = { symbol: string; display_name: string; pip_size: number };
export type BotConfig = { stake: number; minScore: number; maxTrades: number; enabled: boolean };
export type RiskSettings = { maxDailyLoss: number; maxStake: number };
export type TradeRecord = {
    id: string; botId: AssassinBotId; symbol: string; market: string; contractType: ContractType;
    barrier?: string; score: number; contractId: number; transactionId?: number;
    buyPrice: number; payout?: number; profit?: number; status: 'OPEN' | 'WON' | 'LOST' | 'UNKNOWN';
    purchasedAt: number; settledAt?: number; accountLoginId?: string;
    signalDetectedAt?: number; lastTickReceivedAt?: number;
    proposalLatencyMs?: number; buyLatencyMs?: number;
    signalToPurchaseMs?: number; tickToPurchaseMs?: number; settlementDurationMs?: number;
};
export type EngineDiagnostics = {
    expectedMarkets: number;
    availableStreams: number;
    failedSubscriptions: number;
    freshMarkets: number;
    staleMarkets: number;
    historyReadyMarkets: number;
    approvedModels: number;
    lastTickAt: number | null;
    startupDurationMs: number | null;
};
export type EngineSnapshot = {
    markets: Market[]; ticks: Record<string, number>; configs: Record<AssassinBotId, BotConfig>;
    trades: TradeRecord[]; riskSettings: RiskSettings; diagnostics: EngineDiagnostics;
    connected: boolean; scanning: boolean; message: string;
};
const IDS: AssassinBotId[] = ['over-under', 'even-odd', 'matches-differs', 'rise-fall'];
const STORAGE_KEY = 'mrta.assassin-super-bots.v3';
const DEFAULT_RISK_SETTINGS: RiskSettings = { maxDailyLoss: 10, maxStake: 5 };
const DEFAULT_CONFIGS: Record<AssassinBotId, BotConfig> = {
    'over-under': { stake: 1, minScore: 60, maxTrades: 1, enabled: false },
    'even-odd': { stake: 1, minScore: 60, maxTrades: 1, enabled: false },
    'matches-differs': { stake: 1, minScore: 60, maxTrades: 1, enabled: false },
    'rise-fall': { stake: 1, minScore: 60, maxTrades: 1, enabled: false },
};
const safeNumber = (value: unknown, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const round = (value: number, places = 2) => Number(value.toFixed(places));
const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

function isRecord(value: unknown): value is Record<string, any> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readStored(): {
    configs?: Partial<Record<AssassinBotId, Partial<BotConfig>>>;
    trades?: TradeRecord[];
    riskSettings?: Partial<RiskSettings>;
} {
    try {
        if (typeof window === 'undefined' || !window.localStorage) return {};
        const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}');
        if (!isRecord(parsed)) return {};

        const rawConfigs = isRecord(parsed.configs) ? parsed.configs : {};
        const configs: Partial<Record<AssassinBotId, Partial<BotConfig>>> = {};
        IDS.forEach(id => {
            const raw = rawConfigs[id];
            if (!isRecord(raw)) return;
            configs[id] = {
                stake: safeNumber(raw.stake, DEFAULT_CONFIGS[id].stake),
                minScore: safeNumber(raw.minScore, DEFAULT_CONFIGS[id].minScore),
                maxTrades: safeNumber(raw.maxTrades, DEFAULT_CONFIGS[id].maxTrades),
                // Persisted armed states are never restored after a reload.
                enabled: false,
            };
        });

        const validStatuses = new Set(['OPEN', 'WON', 'LOST', 'UNKNOWN']);
        const trades = Array.isArray(parsed.trades)
            ? parsed.trades.filter((item: unknown): item is TradeRecord =>
                isRecord(item)
                && typeof item.id === 'string'
                && IDS.includes(item.botId as AssassinBotId)
                && validStatuses.has(String(item.status))
            ).slice(0, 500).map((item: TradeRecord) => ({
                ...item,
                score: safeNumber(item.score),
                contractId: safeNumber(item.contractId),
                buyPrice: safeNumber(item.buyPrice),
                payout: Number.isFinite(Number(item.payout)) ? Number(item.payout) : undefined,
                profit: Number.isFinite(Number(item.profit)) ? Number(item.profit) : undefined,
                purchasedAt: safeNumber(item.purchasedAt),
                settledAt: Number.isFinite(Number(item.settledAt)) ? Number(item.settledAt) : undefined,
            }))
            : [];

        const rawRisk = isRecord(parsed.riskSettings) ? parsed.riskSettings : {};
        return {
            configs,
            trades,
            riskSettings: {
                maxDailyLoss: safeNumber(rawRisk.maxDailyLoss, DEFAULT_RISK_SETTINGS.maxDailyLoss),
                maxStake: safeNumber(rawRisk.maxStake, DEFAULT_RISK_SETTINGS.maxStake),
            },
        };
    } catch (error) {
        console.warn('Stored Assassin bot data was invalid; safe defaults will be used.', error);
        return {};
    }
}
type PriceBar = { epoch: number; open: number; high: number; low: number; close: number };

export class AssassinSuperBotsEngine {
    private markets: Market[] = [];
    private ticks = new Map<string, number[]>();
    private tickTimes = new Map<string, number[]>();
    private tickReceivedAt = new Map<string, number>();
    private bars = new Map<string, PriceBar[]>();
    private scanTimers = new Map<AssassinBotId, ReturnType<typeof setTimeout>>();
    private uiEmitTimer: ReturnType<typeof setTimeout> | null = null;
    private configs = { ...DEFAULT_CONFIGS };
    private riskSettings: RiskSettings = { ...DEFAULT_RISK_SETTINGS };
    private trades: TradeRecord[] = [];
    private tickSubscription: any = null;
    private contractSubscription: any = null;
    private contractApi: any = null;
    private reconciledLoginId = '';
    private listeners = new Set<(snapshot: EngineSnapshot) => void>();
    private inFlight = new Set<string>();
    private executedSpecialistSignals = new Set<string>();
    private lastSignalKey = new Map<AssassinBotId, string>();
    private tickRequests: Promise<unknown>[] = [];
    private tickSubscriptionIds: string[] = [];
    private accountLoginId = '';
    private message = 'Connect and authorize a Deriv account to start.';
    private connected = false;
    private started = false;
    private startPromise: Promise<void> | null = null;
    private pendingBotStarts = 0;
    private startupGeneration = 0;
    private botStartGeneration: Record<AssassinBotId, number> = { 'over-under': 0, 'even-odd': 0, 'matches-differs': 0, 'rise-fall': 0 };
    private currency = 'USD';
    private validatedModelCount = 0;
    private availableStreamCount = 0;
    private failedSubscriptionCount = 0;
    private historyReadySymbols = new Set<string>();
    private startupStartedAt: number | null = null;
    private lastStartupDurationMs: number | null = null;

    constructor() {
        const stored = readStored();
        const storedRisk = (stored as any).riskSettings || {};
        this.riskSettings = { maxDailyLoss: Math.max(1, Math.min(1000, safeNumber(storedRisk.maxDailyLoss, DEFAULT_RISK_SETTINGS.maxDailyLoss))), maxStake: Math.max(0.35, Math.min(100, safeNumber(storedRisk.maxStake, DEFAULT_RISK_SETTINGS.maxStake))) };
        IDS.forEach(id => { this.configs[id] = { ...this.configs[id], minScore: Math.max(55, safeNumber(this.configs[id].minScore, 60)) }; });
        this.trades = (stored.trades || []).slice(0, 500);
        IDS.forEach(id => { const savedScore = safeNumber(stored.configs?.[id]?.minScore, 60); this.configs[id] = { ...DEFAULT_CONFIGS[id], ...(stored.configs?.[id] || {}), minScore: Math.max(55, Math.min(95, savedScore)), enabled: false }; });
    }
    subscribe(listener: (snapshot: EngineSnapshot) => void) {
        this.listeners.add(listener); listener(this.snapshot());
        return () => { this.listeners.delete(listener); };
    }
    snapshot(): EngineSnapshot {
        const latest: Record<string, number> = {};
        this.ticks.forEach((values, symbol) => { if (values.length) latest[symbol] = values[values.length - 1]; });
        const now = Date.now();
        const freshMarkets = this.markets.filter(market => {
            const receivedAt = this.tickReceivedAt.get(market.symbol) || 0;
            return receivedAt > 0 && now >= receivedAt && now - receivedAt <= 15000;
        }).length;
        const tickTimes = Array.from(this.tickReceivedAt.values());
        const diagnostics: EngineDiagnostics = {
            expectedMarkets: this.markets.length,
            availableStreams: this.availableStreamCount,
            failedSubscriptions: this.failedSubscriptionCount,
            freshMarkets,
            staleMarkets: Math.max(0, this.markets.length - freshMarkets),
            historyReadyMarkets: this.historyReadySymbols.size,
            approvedModels: this.validatedModelCount,
            lastTickAt: tickTimes.length ? Math.max(...tickTimes) : null,
            startupDurationMs: this.lastStartupDurationMs,
        };
        return { markets: this.markets, ticks: latest, configs: this.configs, trades: this.trades, riskSettings: this.riskSettings, diagnostics, connected: this.connected, scanning: IDS.some(id => this.configs[id].enabled), message: this.message };
    }
    private emit(persist = true) { if (persist) this.persist(); const state = this.snapshot(); this.listeners.forEach(listener => listener(state)); }
    private persist() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ configs: this.configs, trades: this.trades.slice(0, 500), riskSettings: this.riskSettings })); } catch (error) { console.warn('Could not persist Assassin bot history in this browser', error); }
    }
    setAccount(account: { is_virtual?: number; currency?: string; balance?: number } | null) {
        const nextLoginId = String((account as any)?.loginid || '');
        if (nextLoginId !== this.accountLoginId) {
            // A feed may still be initializing before any bot is marked enabled.
            // Account changes must cancel that pending startup as well as armed bots.
            if (this.accountLoginId && (this.startPromise || this.started || IDS.some(id => this.configs[id].enabled))) this.emergencyStop();
            this.reconciledLoginId = '';
        }
        this.accountLoginId = nextLoginId;
        this.currency = account?.currency || 'USD';
        this.connected = !!api_base.api && api_base.api.connection.readyState === 1 && api_base.is_authorized;
        if (this.connected) this.ensureContractListener();
        this.emit();
    }
    private assertDemoAccount(expectedLogin = this.accountLoginId): string {
        const account = api_base.account_info as any;
        const login = String(account?.loginid || '');
        if (!api_base.api || !api_base.is_authorized || api_base.api.connection.readyState !== 1) {
            throw new Error('Deriv authorization is unavailable. Reconnect before testing.');
        }
        if (!login || login !== expectedLogin || !isConfirmedDemoAccount(account)) {
            throw new Error('DEMO-ONLY MODE: select a verified Deriv demo account. Real-money accounts are blocked.');
        }
        return login;
    }
    resetTradeHistory() {
        // Reset only the currently selected account. Preserve other accounts and
        // retain this account's OPEN contracts so settlement events remain reconcilable.
        const openContracts = selectOpenAccountTrades(this.trades, this.accountLoginId);
        this.trades = resetAccountTradeHistory(this.trades, this.accountLoginId, 500);
        this.message = openContracts.length
            ? `This account's settled history and statistics reset to 00. ${openContracts.length} open contract(s) were retained for settlement tracking; other account histories were preserved.`
            : "This account's trade history and statistics reset to 00; other account histories were preserved.";
        this.emit();
    }
    updateRiskSettings(patch: Partial<RiskSettings>) {
        this.riskSettings = {
            maxDailyLoss: Math.max(1, Math.min(1000, safeNumber(patch.maxDailyLoss, this.riskSettings.maxDailyLoss))),
            maxStake: Math.max(0.35, Math.min(100, safeNumber(patch.maxStake, this.riskSettings.maxStake))),
        };
        IDS.forEach(id => { if (this.configs[id].stake > this.riskSettings.maxStake) this.configs[id] = { ...this.configs[id], stake: this.riskSettings.maxStake }; });
        this.emit();
    }
    private dailyNetProfit(loginId = this.accountLoginId, now = Date.now()) {
        const start = new Date(now); start.setHours(0, 0, 0, 0);
        return this.trades.filter(trade => trade.accountLoginId === loginId && (trade.status === 'WON' || trade.status === 'LOST') && (trade.settledAt || 0) >= start.getTime() && Number.isFinite(trade.profit)).reduce((sum, trade) => sum + safeNumber(trade.profit), 0);
    }
    private dailyLossBlockReason() {
        const net = this.dailyNetProfit();
        return net <= -this.riskSettings.maxDailyLoss
            ? `Daily loss limit reached (${round(Math.abs(net))} ${this.currency} against ${round(this.riskSettings.maxDailyLoss)} ${this.currency}). All bots are paused until manually re-armed after review.`
            : null;
    }
    updateConfig(id: AssassinBotId, patch: Partial<BotConfig>) {
        const next = { ...this.configs[id], ...patch };
        next.stake = Math.max(0.35, Math.min(this.riskSettings.maxStake, safeNumber(next.stake, 1)));
        next.minScore = Math.max(55, Math.min(95, safeNumber(next.minScore, 60)));
        next.maxTrades = Math.max(1, Math.min(3, Math.floor(safeNumber(next.maxTrades, 1))));
        this.configs = { ...this.configs, [id]: next }; this.emit();
    }
    async startBot(id: AssassinBotId) {
        const requestGeneration = ++this.botStartGeneration[id];
        this.pendingBotStarts += 1;
        try {
            const lossBlock = this.dailyLossBlockReason();
            if (lossBlock) {
                this.emergencyStop();
                this.message = lossBlock;
                this.emit();
                throw new Error(lossBlock);
            }
            if (!api_base.api || !api_base.is_authorized || api_base.api.connection.readyState !== 1) throw new Error('Deriv is not authorized. Log in and wait for the account connection.');
            const authenticatedLogin = this.assertDemoAccount();
            if (!this.started) {
                // Concurrent START clicks share one initialization sequence instead of
                // creating duplicate Deriv subscriptions and competing feed listeners.
                if (!this.startPromise) {
                    this.startPromise = this.startMarketFeed().finally(() => { this.startPromise = null; });
                }
                await this.startPromise;
            }
            // Re-check after asynchronous market/model initialization to close account-switch races.
            this.assertDemoAccount(authenticatedLogin);
            if (requestGeneration !== this.botStartGeneration[id]) {
                throw new Error(`${id} start was cancelled before market initialization completed.`);
            }
            if (!this.started) throw new Error('Market feed startup was cancelled. Start the bot again after reconnecting.');
            this.configs = { ...this.configs, [id]: { ...this.configs[id], enabled: true } };
            this.message = `${id} scanner armed on ${this.markets.length} verified Volatility symbols.`;
            this.emit();
        } finally {
            this.pendingBotStarts = Math.max(0, this.pendingBotStarts - 1);
            // A STOP during concurrent initialization must not tear down another
            // bot's pending startup. The last cancelled request owns final cleanup.
            if (this.pendingBotStarts === 0 && !IDS.some(bot => this.configs[bot].enabled) && this.started) {
                this.stopMarketFeed();
                this.emit();
            }
        }
    }
    /** Arm all four contract bots after a short demo-only live-feed warm-up. */
    async startAllBots(warmupMs = 15000) {
        const authenticatedLogin = this.assertDemoAccount();
        const lossBlock = this.dailyLossBlockReason();
        if (lossBlock) {
            this.emergencyStop();
            this.message = lossBlock;
            this.emit();
            throw new Error(lossBlock);
        }
        this.pendingBotStarts += 1;
        try {
            if (!this.started) {
                if (!this.startPromise) {
                    this.startPromise = this.startMarketFeed().finally(() => { this.startPromise = null; });
                }
                await this.startPromise;
            }
            this.assertDemoAccount(authenticatedLogin);
            const generation = this.startupGeneration;
            this.message = 'Demo feed connected. Completing a 15-second live-data warm-up before arming all four contract bots…';
            this.emit();
            await new Promise<void>(resolve => setTimeout(resolve, Math.max(10000, Math.min(20000, warmupMs))));
            this.assertDemoAccount(authenticatedLogin);
            if (generation !== this.startupGeneration || !this.started) {
                throw new Error('Demo bot start was cancelled by a stop, disconnect, or account change.');
            }
            const finalLossBlock = this.dailyLossBlockReason();
            if (finalLossBlock) {
                this.emergencyStop();
                this.message = finalLossBlock;
                this.emit();
                throw new Error(finalLossBlock);
            }
            this.configs = Object.fromEntries(IDS.map(id => [id, { ...this.configs[id], enabled: true }])) as Record<AssassinBotId, BotConfig>;
            this.message = 'All four automated contract bots are armed on the verified demo account. Orders will be placed only when a fresh, approved model signal clears every existing risk and payout gate.';
            this.emit();
        } finally {
            this.pendingBotStarts = Math.max(0, this.pendingBotStarts - 1);
            if (this.pendingBotStarts === 0 && !IDS.some(id => this.configs[id].enabled) && this.started) {
                this.stopMarketFeed();
                this.emit();
            }
        }
    }
    stopBot(id: AssassinBotId) {
        this.botStartGeneration[id] += 1;
        this.configs = { ...this.configs, [id]: { ...this.configs[id], enabled: false } };
        this.message = `${id} scanner stopped.`;
        if (!IDS.some(bot => this.configs[bot].enabled) && this.pendingBotStarts === 0) this.stopMarketFeed();
        this.emit();
    }
    emergencyStop() {
        IDS.forEach(id => { this.botStartGeneration[id] += 1; });
        this.configs = Object.fromEntries(IDS.map(id => [id, { ...this.configs[id], enabled: false }])) as Record<AssassinBotId, BotConfig>;
        this.message = 'Emergency stop: all scanners disarmed. Open contracts continue to settle at Deriv.';
        this.stopMarketFeed(); this.emit();
    }
    private async startMarketFeed() {
        const generation = ++this.startupGeneration;
        this.startupStartedAt = Date.now();
        this.availableStreamCount = 0;
        this.failedSubscriptionCount = 0;
        this.historyReadySymbols.clear();
        this.lastStartupDurationMs = null;
        this.message = 'Connecting to the AI Prediction Engine and Deriv markets…'; this.emit();
        // A slow or unavailable model registry must not block live market scanning.
        // Only approved models can produce executable predictions.
        void loadValidatedSuperAIModels().then(count => {
            this.validatedModelCount = count;
            if (this.started) {
                this.message = count > 0
                    ? `Loaded ${count} approved AI Prediction Engine model(s). Live market scanning is active.`
                    : 'Live market scanning is active, but no model has passed validation yet. Bots remain in HOLD-only mode.';
                this.emit();
            }
        }).catch(error => {
            if (this.started) {
                this.message = `Live market scanning is active; approved-model registry unavailable (${error?.message || 'request failed'}). No unvalidated trades will be placed.`;
                this.emit();
            }
        });
        const activeResponse: any = await doUntilDone(() => api_base.api!.send({ active_symbols: 'brief' }), [], api_base);
        if (generation !== this.startupGeneration) return;
        if (activeResponse?.error) throw new Error(activeResponse.error.message || 'Unable to load Deriv active symbols.');
        const active = (activeResponse?.active_symbols || []) as any[];
        const expectedSymbols = new Set(['1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V','R_10','R_25','R_50','R_75','R_100']);
        const unique = new Map<string, any>();
        active.forEach((item: any) => {
            const symbol = String(item.underlying_symbol || item.symbol || '');
            const displayName = String(item.underlying_symbol_name || item.display_name || symbol);
            if (expectedSymbols.has(symbol) && !unique.has(symbol)) unique.set(symbol, { ...item, symbol, display_name: displayName });
        });
        const symbols = Array.from(unique.values()).sort((a: any, b: any) => String(a.display_name).localeCompare(String(b.display_name), undefined, { numeric: true }));
        if (symbols.length === 0) throw new Error('Deriv returned no matching Volatility symbols. Check the connection and retry.');
        this.markets = symbols.map((item: any) => ({
            symbol: item.symbol, display_name: item.display_name,
            pip_size: (() => { const pip = safeNumber(item.pip_size ?? item.pip, 2); return pip > 0 && pip < 1 ? Math.max(0, Math.round(-Math.log10(pip))) : Math.max(0, Math.round(pip)); })(),
        }));
        this.emit(false);
        this.ticks = new Map(this.markets.map(market => [market.symbol, []]));
        this.tickTimes = new Map(this.markets.map(market => [market.symbol, []]));
        this.tickReceivedAt = new Map();
        this.bars = new Map(this.markets.map(market => [market.symbol, []]));
        this.tickSubscription = api_base.api!.onMessage().subscribe(({ data }: any) => {
            if (data?.msg_type === 'tick' && data.tick?.symbol) this.onTick(data.tick);
        });
        this.ensureContractListener();
        this.connected = true; this.started = true;
        this.message = `Subscribing to live ticks across ${this.markets.length} available verified Volatility markets…`; this.emit();
        const historyJobs = this.markets.map(async market => {
            try {
                const [candleResponse, tickResponse]: any[] = await Promise.all([
                    doUntilDone(() => api_base.api!.send({ ticks_history: market.symbol, adjust_start_time: 1, count: 500, end: 'latest', granularity: 60, style: 'candles' }), [], api_base),
                    doUntilDone(() => api_base.api!.send({ ticks_history: market.symbol, adjust_start_time: 1, count: 5000, end: 'latest', style: 'ticks' }), [], api_base),
                ]);
                if (generation !== this.startupGeneration) return;
                const seededBars: PriceBar[] = (candleResponse?.candles || []).map((bar: any) => ({ epoch: safeNumber(bar.epoch), open: safeNumber(bar.open), high: safeNumber(bar.high), low: safeNumber(bar.low), close: safeNumber(bar.close) })).filter((bar: PriceBar) => bar.epoch && bar.close > 0);
                if (seededBars.length) this.bars.set(market.symbol, seededBars.slice(-120));
                if (seededBars.length) this.historyReadySymbols.add(market.symbol);
                const history = tickResponse?.history;
                if (history?.prices?.length && history?.times?.length) {
                    const pairs = history.prices.map((price: any, index: number) => ({ quote: safeNumber(price, NaN), time: safeNumber(history.times[index]) * 1000 })).filter((item: any) => Number.isFinite(item.quote) && item.time > 0);
                    const liveQuotes = this.ticks.get(market.symbol) || [];
                    const liveTimes = this.tickTimes.get(market.symbol) || [];
                    const merged = [...pairs, ...liveQuotes.map((quote, index) => ({ quote, time: liveTimes[index] || Date.now() }))].sort((a, b) => a.time - b.time).slice(-5000);
                    const mergedQuotes = merged.map(item => item.quote);
                    const mergedTimes = merged.map(item => item.time);
                    this.ticks.set(market.symbol, mergedQuotes);
                    this.tickTimes.set(market.symbol, mergedTimes);
                    updateSuperAIMarketData(market.symbol, mergedQuotes, market.pip_size);
                }
            } catch (error: any) {
                this.message = `History warm-up unavailable for ${market.display_name}; live feed will warm indicators: ${error?.error?.message || error.message || 'history request failed'}`;
                this.emit();
            }
        });
        let subscribedMarkets = 0;
        const subscriptionFailures: string[] = [];
        let resolveFirstUsableStream!: () => void;
        const firstUsableStream = new Promise<void>(resolve => { resolveFirstUsableStream = resolve; });
        this.tickRequests = this.markets.map(async market => {
            try {
                const response: any = await doUntilDone(() => api_base.api!.send({ ticks: market.symbol, subscribe: 1 }), [], api_base);
                if (generation !== this.startupGeneration) {
                    const staleId = response?.subscription?.id;
                    if (staleId && api_base.api) void doUntilDone(() => api_base.api!.send({ forget: String(staleId) }), [], api_base).catch(() => undefined);
                    return;
                }
                if (response?.error) throw new Error(response.error.message || 'Deriv rejected the tick subscription.');
                const subscriptionId = response?.subscription?.id;
                if (subscriptionId) this.tickSubscriptionIds.push(String(subscriptionId));
                if (response?.tick) this.onTick(response.tick);
                subscribedMarkets += 1;
                this.availableStreamCount = subscribedMarkets;
                if (subscribedMarkets === 1) {
                    resolveFirstUsableStream();
                    this.lastStartupDurationMs = this.startupStartedAt ? Date.now() - this.startupStartedAt : null;
                    this.startupStartedAt = null;
                }
                this.emit(false);
            } catch (error: any) {
                const code = String(error?.error?.code || error?.code || '');
                const detail = String(error?.error?.message || error?.message || 'subscription failed');
                // A stream may already be owned by DBot, Charts or the Market Scanner.
                // The shared WebSocket listener can reuse that stream without a duplicate subscription.
                if (/already.?subscribed/i.test(detail) || /already.?subscribed/i.test(code)) {
                    subscribedMarkets += 1;
                    this.availableStreamCount = subscribedMarkets;
                    if (subscribedMarkets === 1) {
                        resolveFirstUsableStream();
                        this.lastStartupDurationMs = this.startupStartedAt ? Date.now() - this.startupStartedAt : null;
                        this.startupStartedAt = null;
                    }
                    this.emit(false);
                    return;
                }
                subscriptionFailures.push(`${market.display_name}: ${detail}`);
                this.failedSubscriptionCount = subscriptionFailures.length;
                this.emit(false);
            }
        });
        const allSubscriptions = Promise.allSettled(this.tickRequests).then(() => {
            if (generation !== this.startupGeneration) return;
            if (subscribedMarkets === 0) {
                this.lastStartupDurationMs = this.startupStartedAt ? Date.now() - this.startupStartedAt : this.lastStartupDurationMs;
                this.startupStartedAt = null;
                this.stopMarketFeed();
                throw new Error(subscriptionFailures[0] || 'Deriv did not provide any usable market tick streams. Reconnect and retry.');
            }
            if (this.startupStartedAt) this.lastStartupDurationMs = Date.now() - this.startupStartedAt;
            this.startupStartedAt = null;
            const feedStatus = subscriptionFailures.length
                ? ` ${subscribedMarkets}/${this.markets.length} market streams available; ${subscriptionFailures.length} subscription(s) failed and will not block the remaining markets.`
                : ` All ${subscribedMarkets} available market streams connected.`;
            this.message = (this.validatedModelCount > 0
                ? `Live Deriv streams connected. ${this.validatedModelCount} approved model(s) loaded; AI Prediction Engine scanning is active.`
                : 'Live Deriv streams connected. No model has passed validation yet; scanners are active in HOLD-only mode and will not place unvalidated trades.') + feedStatus;
            this.emit();
        });
        // Arm the selected bot as soon as one usable market feed is available.
        // Remaining market subscriptions and historical warm-up continue in parallel.
        await Promise.race([firstUsableStream, allSubscriptions]);
        this.message = `First live market stream connected; remaining market subscriptions are continuing in the background. ${this.validatedModelCount > 0 ? this.validatedModelCount + ' approved model(s) loaded.' : 'No model has passed validation yet; execution remains HOLD-only.'}`;
        this.emit();
        void allSubscriptions.catch(error => {
            if (this.started) {
                this.message = `Market subscription setup failed: ${error?.message || 'no usable market streams'}`;
                this.emit();
            }
        });
        // Historical warm-up runs in the background; validated registry models can
        // score the live stream as soon as the minimum feature window is available.
        void Promise.allSettled(historyJobs);
    }
    private stopMarketFeed() {
        this.startupGeneration += 1;
        this.tickSubscription?.unsubscribe?.(); this.tickSubscription = null;
        this.tickSubscriptionIds.forEach(id => { if (api_base.api) void doUntilDone(() => api_base.api!.send({ forget: id }), [], api_base).catch(() => undefined); });
        this.tickSubscriptionIds = [];
        this.scanTimers.forEach(timer => clearTimeout(timer)); this.scanTimers.clear();
        if (this.uiEmitTimer) { clearTimeout(this.uiEmitTimer); this.uiEmitTimer = null; }
        this.started = false; this.connected = false; this.tickRequests = [];
    }
    private onTick(tick: any) {
        const currentLogin = String((api_base.account_info as any)?.loginid || '');
        if (!currentLogin || currentLogin !== this.accountLoginId || !isConfirmedDemoAccount(api_base.account_info as any)) {
            if (IDS.some(id => this.configs[id].enabled)) this.emergencyStop();
            this.message = 'Deriv account changed or disconnected. All bots are stopped; re-authorize and re-arm.';
            this.emit(); return;
        }
        const symbol = String(tick.symbol);
        const market = this.markets.find(item => item.symbol === symbol);
        if (!market) return;
        const quote = safeNumber(tick.quote, NaN);
        if (!Number.isFinite(quote)) return;
        const epochMs = safeNumber(tick.epoch, Date.now() / 1000) * 1000;
        this.tickReceivedAt.set(symbol, Date.now());
        const values = this.ticks.get(symbol) || [];
        const times = this.tickTimes.get(symbol) || [];
        values.push(quote); times.push(epochMs);
        if (values.length > 5000) { values.shift(); times.shift(); }
        this.ticks.set(symbol, values); this.tickTimes.set(symbol, times);
        appendSuperAITick(symbol, quote, market.pip_size, epochMs);
        const minute = Math.floor(epochMs / 60000) * 60000;
        const bars = this.bars.get(symbol) || [];
        const currentBar = bars[bars.length - 1];
        if (!currentBar || currentBar.epoch * 1000 !== minute) {
            bars.push({ epoch: minute / 1000, open: quote, high: quote, low: quote, close: quote });
            if (bars.length > 120) bars.shift();
        } else {
            currentBar.high = Math.max(currentBar.high, quote);
            currentBar.low = Math.min(currentBar.low, quote);
            currentBar.close = quote;
        }
        this.bars.set(symbol, bars);
        IDS.forEach(id => { if (this.configs[id].enabled) this.scheduleScan(id); });
        if (!this.uiEmitTimer) this.uiEmitTimer = setTimeout(() => { this.uiEmitTimer = null; this.emit(false); }, 250);
    }
    private scheduleScan(id: AssassinBotId) {
        if (this.scanTimers.has(id)) return;
        const timer = setTimeout(() => {
            this.scanTimers.delete(id);
            void this.evaluateBest(id);
        }, 0);
        this.scanTimers.set(id, timer);
    }
    private performanceBlockReason(id: AssassinBotId): string | null {
        // Only evaluate trades from this exact Deriv account; legacy records without
        // an account identifier are deliberately excluded from the performance sample.
        const settled = this.trades
            .filter(trade => trade.botId === id && trade.accountLoginId === this.accountLoginId
                && (trade.status === 'WON' || trade.status === 'LOST')
                && Number.isFinite(trade.profit))
            .sort((a, b) => (b.settledAt || 0) - (a.settledAt || 0))
            .slice(0, 30);
        const lastThree = settled.slice(0, 3);
        if (lastThree.length === 3 && lastThree.every(trade => trade.status === 'LOST')) {
            return 'Three consecutive settled losses: bot paused for review. Check demo results before re-arming.';
        }
        if (settled.length < 20) return null; // No reliable performance estimate yet.
        const netProfit = settled.reduce((sum, trade) => sum + safeNumber(trade.profit), 0);
        const wins = settled.filter(trade => trade.status === 'WON').length;
        const winRate = wins / settled.length;
        const breakEvenRates = settled
            .filter(trade => trade.payout && trade.buyPrice > 0)
            .map(trade => Math.min(1, trade.buyPrice / trade.payout!));
        const breakEvenRate = breakEvenRates.length
            ? average(breakEvenRates)
            : 1;
        if (netProfit <= 0 || winRate < breakEvenRate + 0.03) {
            return `Recent ${settled.length}-trade performance is below payout break-even (win rate ${round(winRate * 100, 1)}%, estimated break-even ${round(breakEvenRate * 100, 1)}%, net ${round(netProfit)} ${this.currency}). Trading paused for this bot.`;
        }
        return null;
    }
    private async evaluateBest(id: AssassinBotId) {
        const config = this.configs[id];
        if (!config.enabled || this.inFlight.has(id)) return;
        const dailyLossBlock = this.dailyLossBlockReason();
        if (dailyLossBlock) {
            this.emergencyStop();
            this.message = dailyLossBlock;
            this.emit();
            return;
        }
        const performanceBlock = this.performanceBlockReason(id);
        if (performanceBlock) {
            this.configs = { ...this.configs, [id]: { ...this.configs[id], enabled: false } };
            this.message = `${id} stopped by the performance guard. ${performanceBlock}`;
            this.emit();
            return;
        }
        const now = Date.now();
        const accountOpenTrades = selectOpenAccountTrades(this.trades, this.accountLoginId);
        const openCount = accountOpenTrades.filter(trade => trade.botId === id).length;
        if (openCount >= config.maxTrades || accountOpenTrades.length >= 4) return;
        const candidates: { market: Market; signal: any; quotes: number[]; score: number }[] = [];
        for (const market of this.markets) {
            const allQuotes = this.ticks.get(market.symbol) || [];
            const bars = this.bars.get(market.symbol) || [];
            const latestBar = bars[bars.length - 1];
            // A recent live tick is required, but the shared model registry may already have
            // the full validated history window. Do not wait for 27 new live ticks.
            if (!latestBar || latestBar.epoch * 1000 < now - 120000 || allQuotes.length < 1) continue;
            // All four specialists now consume the same supervised AI tick-sequence
            // model. No indicator voting or rolling-frequency heuristic can authorize
            // an order. The model must first pass chronological holdout validation.
            const prediction = getHybridPrediction(market.symbol, id);
            if (!prediction || prediction.score < config.minScore) continue;
            const signal = {
                type: prediction.type as ContractType,
                barrier: prediction.barrier,
                score: prediction.score,
                detail: prediction.detail,
            };
            candidates.push({ market, signal, quotes: allQuotes.slice(-80), score: signal.score });
        }
        if (!candidates.length) return;
        candidates.sort((a, b) => b.score - a.score);
        const best = candidates[0];
        const bestBars = this.bars.get(best.market.symbol) || [];
        const signalCandle = bestBars[bestBars.length - 1]?.epoch || 0;
        const signalKey = `${best.market.symbol}|${best.signal.type}|${best.signal.barrier ?? ''}|${signalCandle}`;
        // Prevent duplicate purchases for the same setup in the same M1 candle,
        // without imposing the old fixed 60-second post-trade delay.
        if (this.lastSignalKey.get(id) === signalKey) return;
        const signalDetectedAt = Date.now();
        const lastTickReceivedAt = this.tickReceivedAt.get(best.market.symbol) || signalDetectedAt;
        this.inFlight.add(id);
        try {
            const allowed: Record<AssassinBotId, ContractType[]> = {
                'over-under': ['DIGITOVER', 'DIGITUNDER'],
                'even-odd': ['DIGITEVEN', 'DIGITODD'],
                'matches-differs': ['DIGITMATCH', 'DIGITDIFF'],
                'rise-fall': ['CALL', 'PUT'],
            };
            const login = String((api_base.account_info as any)?.loginid || '');
            const times = this.tickTimes.get(best.market.symbol) || [];
            const latestTickAt = Math.max(...times.slice(-3));
            if (!allowed[id].includes(best.signal.type) || best.score < config.minScore || !Number.isFinite(latestTickAt) || Date.now() - latestTickAt > 15000) {
                this.message = `Best signal on ${best.market.display_name} failed final freshness or strategy validation; waiting for the next tick.`;
                return;
            }
            if (!login || login !== this.accountLoginId || !isConfirmedDemoAccount(api_base.account_info as any) || !api_base.api || !api_base.is_authorized || api_base.api.connection.readyState !== 1) {
                throw new Error('Deriv account or connection changed before purchase; order blocked.');
            }
            this.message = `Strongest signal found: ${best.signal.type} on ${best.market.display_name} (score ${best.score}). Sending Deriv proposal and purchase…`;
            this.emit(false);
            await this.executeTrade(id, best.market, best.signal, config.stake, signalKey, signalDetectedAt, lastTickReceivedAt);
        } catch (error: any) {
            this.message = `Order failed on ${best.market.display_name}: ${error?.error?.message || error.message || 'Deriv proposal or purchase failed'}`;
        } finally {
            this.inFlight.delete(id);
            this.emit();
        }
    }
    /** Routes one independently validated specialist candidate through the existing demo-only order path. */
    async executeIndependentSpecialistDemoTrade(assessment: IndependentContractAssessment, market: Market, tickTime: number): Promise<boolean> {
        if (!this.started || !assessment || assessment.status !== 'READY' || !assessment.contractType) return false;
        const assignment = getIndependentBotContractAssignment(assessment.botId);
        if (assessment.family !== assignment.family || !isContractAllowedForIndependentBot(assessment.botId, assessment.contractType)) return false;
        const familyBot: AssassinBotId = assignment.family === 'RISE_FALL' ? 'rise-fall'
            : assignment.family === 'EVEN_ODD' ? 'even-odd'
            : assignment.family === 'OVER_UNDER' ? 'over-under' : 'matches-differs';
        if (!this.configs[familyBot].enabled) return false;
        const marketIsActive = this.markets.some(item => item.symbol === market.symbol);
        if (!marketIsActive || !Number.isFinite(market.pip_size) || market.pip_size < 0) return false;
        const tickAtMs = tickTime > 1e12 ? tickTime : tickTime * 1000;
        const now = Date.now();
        if (!Number.isFinite(tickAtMs) || tickAtMs <= 0 || now < tickAtMs || now - tickAtMs > 15000) return false;
        const validation = getIndependentContractValidation(assessment.botId, market.symbol, assessment.contractType, assessment.barrier);
        // Sample sufficiency is checked here; the exact live proposal break-even
        // and required +3% edge are checked after Deriv returns the proposal.
        if (validation.settled < 500) return false;
        const lowerBound = validation.lowerConfidenceBound;
        if (lowerBound === null || !Number.isFinite(lowerBound) || lowerBound <= 0 || lowerBound >= 1) return false;
        const signalKey = ['specialist', assessment.botId, market.symbol, assessment.contractType, assessment.barrier ?? '', String(tickTime)].join(':');
        if (this.inFlight.has(signalKey) || this.executedSpecialistSignals.has(signalKey)) return false;
        this.assertDemoAccount();
        this.inFlight.add(signalKey);
        this.executedSpecialistSignals.add(signalKey);
        if (this.executedSpecialistSignals.size > 10000) {
            const oldest = this.executedSpecialistSignals.values().next().value;
            if (oldest) this.executedSpecialistSignals.delete(oldest);
        }
        try {
            await this.executeTrade(familyBot, market, {
                type: assessment.contractType,
                barrier: assessment.barrier,
                score: lowerBound * 100,
                detail: `Independent specialist ${assessment.botId}; chronological forward-test Wilson 95% lower bound ${(lowerBound * 100).toFixed(2)}%.`,
                forwardValidation: validation,
            }, this.configs[familyBot].stake, signalKey, tickAtMs, now);
            return true;
        } finally {
            this.inFlight.delete(signalKey);
        }
    }

    private async executeTrade(id: AssassinBotId, market: Market, signal: { type: ContractType; barrier?: string; score: number; detail: string; forwardValidation?: IndependentContractValidationSummary }, stake: number, signalKey: string, signalDetectedAt: number, lastTickReceivedAt: number) {
        const authenticatedLogin = this.assertDemoAccount();
        const dailyLossBlock = this.dailyLossBlockReason();
        if (dailyLossBlock) { this.emergencyStop(); throw new Error(dailyLossBlock); }
        if (stake > this.riskSettings.maxStake) throw new Error(`Risk Guardian blocked stake above the configured cap of ${this.riskSettings.maxStake} ${this.currency}.`);
        if (!api_base.api || !api_base.is_authorized) throw new Error('Deriv authorization was lost.');
        const request: any = {
            proposal: 1, amount: stake, basis: 'stake', contract_type: signal.type,
            currency: this.currency, duration: 1,
            duration_unit: 't', underlying_symbol: market.symbol,
        };
        if (signal.barrier !== undefined) request.barrier = signal.barrier;
        const proposalRequestedAt = Date.now();
        const proposalResponse: any = await doUntilDone(() => api_base.api!.send(request), [], api_base);
        const proposalReceivedAt = Date.now();
        const proposal = proposalResponse?.proposal;
        if (!proposal?.id || !Number.isFinite(Number(proposal.ask_price))) throw new Error(proposalResponse?.error?.message || 'Deriv did not return a valid proposal.');
        const askPrice = safeNumber(proposal.ask_price);
        const expectedPayout = safeNumber(proposal.payout);
        if (!(askPrice > 0) || !(expectedPayout > askPrice)) throw new Error('Proposal payout is unavailable or invalid; the AI edge check blocked this trade.');
        const payoutBreakEven = askPrice / expectedPayout;
        if (signal.forwardValidation && !isIndependentContractEvidenceEligible(signal.forwardValidation, payoutBreakEven, 0.03)) {
            throw new Error('Specialist demo order blocked: 500+ chronological outcomes and a Wilson lower bound above the live proposal break-even plus 3% are required.');
        }
        const modelProbability = signal.score / 100;
        const requiredProbability = payoutBreakEven + 0.03;
        if (modelProbability < requiredProbability) {
            throw new Error(`AI edge filter rejected ${signal.type}: estimated confidence ${(modelProbability * 100).toFixed(1)}% does not clear payout break-even ${(payoutBreakEven * 100).toFixed(1)}% plus the 3% safety margin.`);
        }
        // Proposal calls are asynchronous: re-validate the exact account immediately before purchase.
        this.assertDemoAccount(authenticatedLogin);
        const finalDailyLossBlock = this.dailyLossBlockReason();
        if (finalDailyLossBlock) { this.emergencyStop(); throw new Error(finalDailyLossBlock); }
        if (stake > this.riskSettings.maxStake) throw new Error('Risk Guardian blocked this purchase because the configured stake cap changed during proposal validation.');
        const buyRequestedAt = Date.now();
        const buyResponse: any = await doUntilDone(() => api_base.api!.send({ buy: proposal.id, price: askPrice }), [], api_base);
        const purchasedAt = Date.now();
        const buy = buyResponse?.buy;
        if (!buy?.contract_id) throw new Error(buyResponse?.error?.message || 'Deriv did not confirm the purchase.');
        const trade: TradeRecord = {
            id: `${buy.contract_id}-${purchasedAt}`, botId: id, symbol: market.symbol,
            market: market.display_name, contractType: signal.type, barrier: signal.barrier,
            score: signal.score, contractId: Number(buy.contract_id), transactionId: buy.transaction_id,
            buyPrice: safeNumber(buy.buy_price, askPrice), payout: expectedPayout,
            status: 'OPEN', purchasedAt, accountLoginId: authenticatedLogin,
            signalDetectedAt, lastTickReceivedAt,
            proposalLatencyMs: Math.max(0, proposalReceivedAt - proposalRequestedAt),
            buyLatencyMs: Math.max(0, purchasedAt - buyRequestedAt),
            signalToPurchaseMs: Math.max(0, purchasedAt - signalDetectedAt),
            tickToPurchaseMs: Math.max(0, purchasedAt - lastTickReceivedAt),
        };
        this.trades = [trade, ...this.trades].slice(0, 500);
        this.lastSignalKey.set(id, signalKey);
        this.message = `Purchased ${signal.type} on ${market.display_name}. Awaiting Deriv settlement.`;
        this.emit();

    }
    private ensureContractListener() {
        if (!api_base.api) return;
        if (this.contractApi !== api_base.api) {
            this.contractSubscription?.unsubscribe?.();
            this.contractApi = api_base.api;
            this.contractSubscription = api_base.api.onMessage().subscribe(({ data }: any) => {
                if (data?.msg_type === 'proposal_open_contract' && data.proposal_open_contract) this.onContract(data.proposal_open_contract);
            });
            this.reconciledLoginId = '';
        }
        if (this.accountLoginId && this.reconciledLoginId !== this.accountLoginId) {
            this.reconciledLoginId = this.accountLoginId;
            selectOpenAccountTrades(this.trades, this.accountLoginId).forEach(trade => {
                void doUntilDone(() => api_base.api!.send({ proposal_open_contract: 1, contract_id: trade.contractId }), [], api_base)
                    .then((response: any) => { if (response?.proposal_open_contract) this.onContract(response.proposal_open_contract); })
                    .catch((error: any) => { this.message = `Could not reconcile contract ${trade.contractId}: ${error?.error?.message || error.message || 'Deriv request failed'}`; this.emit(); });
            });
        }
    }
    dispose() { this.emergencyStop(); this.contractSubscription?.unsubscribe?.(); this.contractSubscription = null; this.contractApi = null; }
    private onContract(contract: any) {
        const contractId = Number(contract.contract_id);
        const index = this.trades.findIndex(trade => trade.accountLoginId === this.accountLoginId && trade.contractId === contractId && trade.status === 'OPEN');
        if (index < 0) return;
        const current = this.trades[index];
        const updated = { ...current, profit: safeNumber(contract.profit, current.profit), payout: safeNumber(contract.payout, current.payout) };
        if (contract.is_sold || contract.is_expired) {
            const profit = safeNumber(contract.profit, 0);
            updated.status = profit > 0 ? 'WON' : profit < 0 ? 'LOST' : 'UNKNOWN';
            updated.settledAt = Date.now();
            updated.settlementDurationMs = Math.max(0, updated.settledAt - current.purchasedAt);
            this.message = `Settled ${current.market}: ${updated.status} (${profit >= 0 ? '+' : ''}${round(profit)} ${this.currency}).`;
        }
        this.trades = [...this.trades]; this.trades[index] = updated;
        const dailyLossBlock = this.dailyLossBlockReason();
        if (dailyLossBlock) { this.emergencyStop(); this.message = dailyLossBlock; }
        this.emit();
    }
}

let sharedAssassinEngine: AssassinSuperBotsEngine | null = null;
export const getAssassinSuperBotsEngine = () => {
    if (!sharedAssassinEngine) sharedAssassinEngine = new AssassinSuperBotsEngine();
    return sharedAssassinEngine;
};
