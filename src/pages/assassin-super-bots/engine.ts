import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import { isDemoAccount } from '@/utils/account-helpers';

export type AssassinBotId = 'over-under' | 'even-odd' | 'matches-differs' | 'rise-fall';
export type ContractType = 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD' | 'DIGITMATCH' | 'DIGITDIFF' | 'CALL' | 'PUT';
export type Market = { symbol: string; display_name: string; pip_size: number };
export type BotConfig = { stake: number; minScore: number; maxTrades: number; enabled: boolean };
export type TradeRecord = {
    id: string; botId: AssassinBotId; symbol: string; market: string; contractType: ContractType;
    barrier?: string; score: number; contractId: number; transactionId?: number;
    buyPrice: number; payout?: number; profit?: number; status: 'OPEN' | 'WON' | 'LOST' | 'UNKNOWN';
    purchasedAt: number; settledAt?: number;
};
export type EngineSnapshot = {
    markets: Market[]; ticks: Record<string, number>; configs: Record<AssassinBotId, BotConfig>;
    trades: TradeRecord[]; connected: boolean; scanning: boolean; message: string;
};
const IDS: AssassinBotId[] = ['over-under', 'even-odd', 'matches-differs', 'rise-fall'];
const STORAGE_KEY = 'mrta.assassin-super-bots.v2';
const DEFAULT_CONFIGS: Record<AssassinBotId, BotConfig> = {
    'over-under': { stake: 1, minScore: 78, maxTrades: 1, enabled: false },
    'even-odd': { stake: 1, minScore: 78, maxTrades: 1, enabled: false },
    'matches-differs': { stake: 1, minScore: 78, maxTrades: 1, enabled: false },
    'rise-fall': { stake: 1, minScore: 78, maxTrades: 1, enabled: false },
};
const safeNumber = (value: unknown, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const round = (value: number, places = 2) => Number(value.toFixed(places));

function readStored(): { configs?: Record<AssassinBotId, BotConfig>; trades?: TradeRecord[] } {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { return {}; }
}
function lastDigit(quote: number, decimals: number) {
    const value = quote.toFixed(Math.max(0, Math.min(10, decimals)));
    return Number(value[value.length - 1]);
}
function ema(values: number[], period: number) {
    if (values.length < period) return values[values.length - 1] || 0;
    const k = 2 / (period + 1);
    let result = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
    for (const value of values.slice(period)) result = value * k + result * (1 - k);
    return result;
}
function rsi(values: number[], period = 14) {
    if (values.length <= period) return 50;
    let gains = 0, losses = 0;
    for (let i = values.length - period; i < values.length; i++) {
        const change = values[i] - values[i - 1];
        if (change > 0) gains += change; else losses -= change;
    }
    if (!losses) return 100;
    const rs = gains / losses;
    return 100 - 100 / (1 + rs);
}
function technicalSignal(values: number[]) {
    const tail = values.slice(-80);
    const fast = ema(tail, 12), slow = ema(tail, 26), signal = ema(tail.slice(-35).map((_, i, a) => {
        const end = tail.length - a.length + i + 1;
        return ema(tail.slice(0, end), 12) - ema(tail.slice(0, end), 26);
    }), 9);
    const mean = tail.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, tail.length);
    const variance = tail.slice(-20).reduce((a, b) => a + (b - mean) ** 2, 0) / Math.min(20, tail.length);
    const deviation = Math.sqrt(variance);
    const current = tail[tail.length - 1];
    const momentum = fast - slow;
    const macdHistogram = momentum - signal;
    const relativeStrength = rsi(tail);
    const upper = mean + 2 * deviation, lower = mean - 2 * deviation;
    const recentHigh = Math.max(...tail.slice(-14)), recentLow = Math.min(...tail.slice(-14));
    const stochastic = recentHigh === recentLow ? 50 : ((current - recentLow) / (recentHigh - recentLow)) * 100;
    const recentMoves = tail.slice(-15).slice(1).map((value, index) => value - tail.slice(-15)[index]);
    const atr = recentMoves.reduce((sum, move) => sum + Math.abs(move), 0) / Math.max(1, recentMoves.length);
    const positiveMove = recentMoves.reduce((sum, move) => sum + Math.max(0, move), 0);
    const negativeMove = recentMoves.reduce((sum, move) => sum + Math.max(0, -move), 0);
    const directionStrength = positiveMove + negativeMove === 0 ? 0 : Math.abs(positiveMove - negativeMove) / (positiveMove + negativeMove) * 100;
    let up = 0, down = 0;
    if (current > fast) up += 1;
    if (fast > slow) up += 1; else down += 1;
    if (macdHistogram > 0) up += 1; else down += 1;
    if (relativeStrength > 52 && relativeStrength < 75) up += 1;
    if (relativeStrength < 48 && relativeStrength > 25) down += 1;
    if (current > mean && stochastic > 50) up += 1;
    if (directionStrength > 20) { if (positiveMove > negativeMove) up += 0.5; else down += 0.5; }
    if (current < mean && stochastic < 50) down += 1;
    if (current > upper) down += 0.5;
    if (current < lower) up += 0.5;
    const direction = up > down ? 'CALL' : down > up ? 'PUT' : null;
    const score = Math.min(96, 50 + Math.abs(up - down) * 9 + Math.min(8, Math.abs(momentum) / Math.max(deviation, 1e-9) * 5));
    return { direction, score: Math.round(score), rsi: round(relativeStrength, 1), emaFast: round(fast, 5), emaSlow: round(slow, 5), macd: round(macdHistogram, 6), bollinger: { upper: round(upper, 5), lower: round(lower, 5) }, stochastic: round(stochastic, 1), atr: round(atr, 6), directionStrength: round(directionStrength, 1) };
}
function analyseDigits(ticks: number[], decimals: number, botId: AssassinBotId) {
    const digits = ticks.slice(-200).map(value => lastDigit(value, decimals));
    if (digits.length < 80) return null;
    const counts = Array.from({ length: 10 }, (_, digit) => digits.filter(value => value === digit).length);
    const even = counts.filter((_, digit) => digit % 2 === 0).reduce((a, b) => a + b, 0) / digits.length;
    const over = counts.slice(5).reduce((a, b) => a + b, 0) / digits.length;
    const sorted = counts.map((count, digit) => ({ digit, probability: count / digits.length })).sort((a, b) => a.probability - b.probability);
    if (botId === 'over-under') {
        const type: ContractType = over >= 0.5 ? 'DIGITOVER' : 'DIGITUNDER';
        const probability = type === 'DIGITOVER' ? over : 1 - over;
        return { type, barrier: type === 'DIGITOVER' ? '4' : '5', score: Math.round(50 + Math.abs(probability - 0.5) * 400), detail: `Over-4 frequency ${round(over * 100, 1)}%; 200-tick sample` };
    }
    if (botId === 'even-odd') {
        const type: ContractType = even >= 0.5 ? 'DIGITEVEN' : 'DIGITODD';
        const probability = type === 'DIGITEVEN' ? even : 1 - even;
        return { type, score: Math.round(50 + Math.abs(probability - 0.5) * 400), detail: `Even-digit frequency ${round(even * 100, 1)}%; 200-tick sample` };
    }
    const rare = sorted[0];
    const common = sorted[9];
    const match = common.probability >= 0.15;
    const chosenDigit = match ? common : rare;
    const score = match ? Math.round(50 + common.probability * 250) : Math.round(50 + (1 - rare.probability) * 50);
    return { type: match ? 'DIGITMATCH' as ContractType : 'DIGITDIFF' as ContractType, barrier: String(chosenDigit.digit), score: Math.min(95, score), detail: `${match ? 'Most frequent' : 'Least frequent'} digit ${chosenDigit.digit}; rolling 200-tick distribution` };
}

export class AssassinSuperBotsEngine {
    private markets: Market[] = [];
    private ticks = new Map<string, number[]>();
    private configs = { ...DEFAULT_CONFIGS };
    private trades: TradeRecord[] = [];
    private tickSubscription: any = null;
    private contractSubscription: any = null;
    private contractApi: any = null;
    private reconciledLoginId = '';
    private listeners = new Set<(snapshot: EngineSnapshot) => void>();
    private lastTradeTick = new Map<string, number>();
    private lastAiAt = new Map<string, number>();
    private inFlight = new Set<string>();
    private tickRequests: Promise<unknown>[] = [];
    private tickSubscriptionIds: string[] = [];
    private accountLoginId = '';
    private message = 'Connect and authorize a Deriv account to start.';
    private connected = false;
    private started = false;
    private demoAccount = true;
    private liveUnlocked = false;
    private currency = 'USD';
    private balance = 0;

    constructor() {
        const stored = readStored();
        this.configs = { ...DEFAULT_CONFIGS, ...(stored.configs || {}) };
        this.trades = (stored.trades || []).slice(0, 500);
        IDS.forEach(id => { this.configs[id] = { ...DEFAULT_CONFIGS[id], ...(stored.configs?.[id] || {}), enabled: false }; });
    }
    subscribe(listener: (snapshot: EngineSnapshot) => void) {
        this.listeners.add(listener); listener(this.snapshot());
        return () => { this.listeners.delete(listener); };
    }
    snapshot(): EngineSnapshot {
        const latest: Record<string, number> = {};
        this.ticks.forEach((values, symbol) => { if (values.length) latest[symbol] = values[values.length - 1]; });
        return { markets: this.markets, ticks: latest, configs: this.configs, trades: this.trades, connected: this.connected, scanning: IDS.some(id => this.configs[id].enabled), message: this.message };
    }
    private emit(persist = true) { if (persist) this.persist(); const state = this.snapshot(); this.listeners.forEach(listener => listener(state)); }
    private persist() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ configs: this.configs, trades: this.trades.slice(0, 500) })); } catch (error) { console.warn('Could not persist Assassin bot history in this browser', error); }
    }
    setAccount(account: { is_virtual?: number; currency?: string; balance?: number } | null) {
        const nextLoginId = String((account as any)?.loginid || '');
        if (nextLoginId !== this.accountLoginId) {
            if (this.accountLoginId && IDS.some(id => this.configs[id].enabled)) this.emergencyStop();
            this.liveUnlocked = false;
            this.reconciledLoginId = ''; 
        }
        this.accountLoginId = nextLoginId;
        this.demoAccount = !!nextLoginId && isDemoAccount(nextLoginId);
        this.currency = account?.currency || 'USD';
        this.balance = safeNumber(account?.balance);
        this.connected = !!api_base.api && api_base.api.connection.readyState === 1 && api_base.is_authorized;
        if (this.connected) this.ensureContractListener();
        this.emit();
    }
    setLiveUnlocked(unlocked: boolean) { this.liveUnlocked = unlocked; this.emit(); }
    updateConfig(id: AssassinBotId, patch: Partial<BotConfig>) {
        const next = { ...this.configs[id], ...patch };
        next.stake = Math.max(0.35, Math.min(100, safeNumber(next.stake, 1)));
        next.minScore = Math.max(60, Math.min(99, safeNumber(next.minScore, 78)));
        next.maxTrades = Math.max(1, Math.min(3, Math.floor(safeNumber(next.maxTrades, 1))));
        this.configs = { ...this.configs, [id]: next }; this.emit();
    }
    async startBot(id: AssassinBotId) {
        if (!api_base.api || !api_base.is_authorized || api_base.api.connection.readyState !== 1) throw new Error('Deriv is not authorized. Log in and wait for the account connection.');
        const authenticatedLogin = String((api_base.account_info as any)?.loginid || '');
        if (!authenticatedLogin) throw new Error('No authenticated Deriv account was found.');
        if (authenticatedLogin !== this.accountLoginId) throw new Error('The selected Deriv account changed. Reopen Assassin Super Bots and arm the scanner again.');
        const real = !isDemoAccount(authenticatedLogin);
        if (real && !this.liveUnlocked) throw new Error('Live trading is locked. Explicitly unlock live trading and confirm the risk notice first.');
        if (real && !this.balance) throw new Error('Live account balance is unavailable; trading is blocked.');
        if (!this.started) await this.startMarketFeed();
        this.configs = { ...this.configs, [id]: { ...this.configs[id], enabled: true } };
        this.message = `${id} scanner armed on ${this.markets.length} verified Volatility symbols.`;
        this.emit();
    }
    stopBot(id: AssassinBotId) {
        this.configs = { ...this.configs, [id]: { ...this.configs[id], enabled: false } };
        this.message = `${id} scanner stopped.`;
        if (!IDS.some(bot => this.configs[bot].enabled)) this.stopMarketFeed();
        this.emit();
    }
    emergencyStop() {
        this.configs = Object.fromEntries(IDS.map(id => [id, { ...this.configs[id], enabled: false }])) as Record<AssassinBotId, BotConfig>;
        this.message = 'Emergency stop: all scanners disarmed. Open contracts continue to settle at Deriv.';
        this.stopMarketFeed(); this.emit();
    }
    private async startMarketFeed() {
        this.message = 'Loading the live Deriv active-symbol catalogue…'; this.emit();
        const active = await api_base.getActiveSymbols();
        const unique = new Map<string, any>();
        active.filter((item: any) => /^volatility\s+\d+/i.test(String(item.display_name || '')) && (item.market === 'synthetic_index' || /synthetic/i.test(String(item.market_display_name || item.market || ''))))
            .forEach((item: any) => { if (item.symbol && !unique.has(item.symbol)) unique.set(item.symbol, item); });
        const symbols = Array.from(unique.values()).sort((a: any, b: any) => String(a.display_name).localeCompare(String(b.display_name), undefined, { numeric: true }));
        if (symbols.length !== 13) throw new Error(`Deriv returned ${symbols.length} matching Volatility symbols, not 13. Trading is blocked until the full 13-symbol universe can be verified.`);
        this.markets = symbols.map((item: any) => ({
            symbol: item.symbol, display_name: item.display_name,
            pip_size: (() => { const pip = safeNumber(item.pip_size ?? item.pip, 2); return pip > 0 && pip < 1 ? Math.max(0, Math.round(-Math.log10(pip))) : Math.max(0, Math.round(pip)); })(),
        }));
        this.ticks = new Map(this.markets.map(market => [market.symbol, []]));
        this.tickSubscription = api_base.api!.onMessage().subscribe(({ data }: any) => {
            if (data?.msg_type === 'tick' && data.tick?.symbol) this.onTick(data.tick);
        });
        this.ensureContractListener();
        this.connected = true; this.started = true;
        this.message = 'Subscribing to live ticks across all 13 verified Volatility markets…'; this.emit();
        this.tickRequests = this.markets.map(async market => {
            try {
                const response: any = await doUntilDone(() => api_base.api!.send({ ticks: market.symbol, subscribe: 1 }), [], api_base);
                const subscriptionId = response?.subscription?.id;
                if (subscriptionId) this.tickSubscriptionIds.push(String(subscriptionId));
                if (response?.tick) this.onTick(response.tick);
            } catch (error: any) {
                this.message = `Market feed error (${market.display_name}): ${error?.error?.message || error.message || 'subscription failed'}`; this.emit();
                throw error;
            }
        });
        try { await Promise.all(this.tickRequests); } catch (error) { this.stopMarketFeed(); throw error; }
        this.message = 'Live market feed connected. Waiting for qualifying signals.'; this.emit();
    }
    private stopMarketFeed() {
        this.tickSubscription?.unsubscribe?.(); this.tickSubscription = null;
        this.tickSubscriptionIds.forEach(id => { if (api_base.api) void doUntilDone(() => api_base.api!.send({ forget: id }), [], api_base).catch(() => undefined); });
        this.tickSubscriptionIds = [];
        this.started = false; this.connected = false; this.tickRequests = [];
    }
    private onTick(tick: any) {
        const currentLogin = String((api_base.account_info as any)?.loginid || '');
        if (!currentLogin || currentLogin !== this.accountLoginId) {
            if (IDS.some(id => this.configs[id].enabled)) this.emergencyStop();
            this.liveUnlocked = false;
            this.message = 'Deriv account changed or disconnected. All bots are stopped; re-authorize and re-arm.';
            this.emit(); return;
        }
        const symbol = String(tick.symbol);
        const market = this.markets.find(item => item.symbol === symbol);
        if (!market) return;
        const quote = safeNumber(tick.quote, NaN);
        if (!Number.isFinite(quote)) return;
        const values = this.ticks.get(symbol) || [];
        values.push(quote); if (values.length > 500) values.shift();
        this.ticks.set(symbol, values);
        IDS.forEach(id => { if (this.configs[id].enabled) void this.evaluate(id, market, values); });
        this.emit(false);
    }
    private async evaluate(id: AssassinBotId, market: Market, values: number[]) {
        const config = this.configs[id];
        const today = new Date().toDateString();
        const settledToday = this.trades.filter(trade => trade.settledAt && new Date(trade.settledAt).toDateString() === today);
        const dailyProfit = settledToday.reduce((sum, trade) => sum + safeNumber(trade.profit), 0);
        const dailyLossLimit = this.demoAccount ? 10 : Math.max(0.01, Math.min(10, this.balance * 0.02));
        if (settledToday.length >= 20 || dailyProfit <= -dailyLossLimit) {
            this.configs = Object.fromEntries(IDS.map(bot => [bot, { ...this.configs[bot], enabled: false }])) as Record<AssassinBotId, BotConfig>;
            this.message = dailyProfit <= -dailyLossLimit
                ? `Daily loss limit reached (${round(dailyProfit)} ${this.currency}); all bots stopped.`
                : 'Daily limit reached (20 settled contracts); all bots stopped.';
            this.stopMarketFeed(); this.emit(); return;
        }
        const key = `${id}:${market.symbol}`;
        if (!config.enabled || values.length < (id === 'rise-fall' ? 80 : 80) || this.inFlight.has(key)) return;
        const openCount = this.trades.filter(trade => trade.botId === id && trade.status === 'OPEN').length;
        if (openCount >= config.maxTrades) return;
        const lastTradeAt = this.lastTradeTick.get(key) || 0;
        if (values.length - lastTradeAt < 15) return;
        const lastAiAt = this.lastAiAt.get(key) || 0;
        if (Date.now() - lastAiAt < 45000) return;
        let signal: any;
        if (id === 'rise-fall') {
            const analysis = technicalSignal(values);
            if (!analysis.direction || analysis.score < config.minScore) return;
            signal = { type: analysis.direction as ContractType, score: analysis.score, detail: `RSI ${analysis.rsi}; EMA12/26 ${analysis.emaFast}/${analysis.emaSlow}; MACD ${analysis.macd}; Bollinger ${analysis.bollinger.lower}–${analysis.bollinger.upper}; Stochastic ${analysis.stochastic}; ATR ${analysis.atr}; directional-movement proxy ${analysis.directionStrength}` };
        } else {
            signal = analyseDigits(values, market.pip_size, id);
            if (!signal || signal.score < config.minScore) return;
        }
        if (this.trades.filter(trade => trade.status === 'OPEN').length >= 4) return;
        this.inFlight.add(key); this.lastTradeTick.set(key, values.length); this.lastAiAt.set(key, Date.now());
        try {
            const decision = await this.validateWithAI(id, market, signal, values);
            if (!decision.approve || decision.confidence < 55) {
                this.message = `AI risk filter rejected ${signal.type} on ${market.display_name}: ${decision.reason}`;
                return;
            }
            this.message = `AI filter approved ${signal.type} on ${market.display_name} (review score ${decision.confidence}/100). Requesting Deriv proposal…`;
            await this.executeTrade(id, market, signal, config.stake);
        } catch (error: any) { this.message = `No order placed on ${market.display_name}: ${error?.error?.message || error.message || 'Deriv or AI request failed'}`; }
        finally { this.inFlight.delete(key); this.emit(); }
    }
    private async validateWithAI(
        id: AssassinBotId,
        market: Market,
        signal: { type: ContractType; barrier?: string; score: number; detail: string },
        values: number[]
    ): Promise<{ approve: boolean; confidence: number; reason: string }> {
        const response = await fetch('/api/assassin-ai', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                botId: id, symbol: market.symbol, market: market.display_name,
                contractType: signal.type, barrier: signal.barrier, score: signal.score,
                analysis: signal.detail, recentQuotes: values.slice(-80),
            }),
        });
        const decision: any = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(decision?.message || decision?.error || 'AI risk filter is unavailable; trade blocked.');
        return {
            approve: decision.approve === true,
            confidence: safeNumber(decision.confidence),
            reason: String(decision.reason || 'No reason provided.'),
        };
    }
    private async executeTrade(id: AssassinBotId, market: Market, signal: { type: ContractType; barrier?: string; score: number; detail: string }, stake: number) {
        const authenticatedLogin = String((api_base.account_info as any)?.loginid || '');
        if (!authenticatedLogin || authenticatedLogin !== this.accountLoginId) throw new Error('Deriv account changed during execution; order blocked.');
        const isReal = !isDemoAccount(authenticatedLogin);
        if (isReal && !this.liveUnlocked) throw new Error('Live trading is locked.');
        if (isReal && stake > this.balance * 0.02) throw new Error('Stake exceeds the 2% per-trade live risk cap for this account balance.');
        if (!api_base.api || !api_base.is_authorized) throw new Error('Deriv authorization was lost.');
        const request: any = {
            proposal: 1, amount: stake, basis: 'stake', contract_type: signal.type,
            currency: this.currency, duration: id === 'rise-fall' ? 5 : 1,
            duration_unit: 't', underlying_symbol: market.symbol,
        };
        if (signal.barrier !== undefined) request.barrier = signal.barrier;
        const proposalResponse: any = await doUntilDone(() => api_base.api!.send(request), [], api_base);
        const proposal = proposalResponse?.proposal;
        if (!proposal?.id || !Number.isFinite(Number(proposal.ask_price))) throw new Error(proposalResponse?.error?.message || 'Deriv did not return a valid proposal.');
        const buyResponse: any = await doUntilDone(() => api_base.api!.send({ buy: proposal.id, price: Number(proposal.ask_price) }), [], api_base);
        const buy = buyResponse?.buy;
        if (!buy?.contract_id) throw new Error(buyResponse?.error?.message || 'Deriv did not confirm the purchase.');
        const trade: TradeRecord = {
            id: `${buy.contract_id}-${Date.now()}`, botId: id, symbol: market.symbol,
            market: market.display_name, contractType: signal.type, barrier: signal.barrier,
            score: signal.score, contractId: Number(buy.contract_id), transactionId: buy.transaction_id,
            buyPrice: safeNumber(buy.buy_price, safeNumber(proposal.ask_price)), payout: safeNumber(proposal.payout),
            status: 'OPEN', purchasedAt: Date.now(),
        };
        this.trades = [trade, ...this.trades].slice(0, 500);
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
            this.trades.filter(trade => trade.status === 'OPEN').forEach(trade => {
                void doUntilDone(() => api_base.api!.send({ proposal_open_contract: 1, contract_id: trade.contractId }), [], api_base)
                    .then((response: any) => { if (response?.proposal_open_contract) this.onContract(response.proposal_open_contract); })
                    .catch((error: any) => { this.message = `Could not reconcile contract ${trade.contractId}: ${error?.error?.message || error.message || 'Deriv request failed'}`; this.emit(); });
            });
        }
    }
    dispose() { this.emergencyStop(); this.contractSubscription?.unsubscribe?.(); this.contractSubscription = null; this.contractApi = null; }
    private onContract(contract: any) {
        const contractId = Number(contract.contract_id);
        const index = this.trades.findIndex(trade => trade.contractId === contractId && trade.status === 'OPEN');
        if (index < 0) return;
        const current = this.trades[index];
        const updated = { ...current, profit: safeNumber(contract.profit, current.profit), payout: safeNumber(contract.payout, current.payout) };
        if (contract.is_sold || contract.is_expired) {
            const profit = safeNumber(contract.profit, 0);
            updated.status = profit > 0 ? 'WON' : profit < 0 ? 'LOST' : 'UNKNOWN';
            updated.settledAt = Date.now();
            this.message = `Settled ${current.market}: ${updated.status} (${profit >= 0 ? '+' : ''}${round(profit)} ${this.currency}).`;
        }
        this.trades = [...this.trades]; this.trades[index] = updated;
        this.emit();
    }
}

let sharedAssassinEngine: AssassinSuperBotsEngine | null = null;
export const getAssassinSuperBotsEngine = () => {
    if (!sharedAssassinEngine) sharedAssassinEngine = new AssassinSuperBotsEngine();
    return sharedAssassinEngine;
};
