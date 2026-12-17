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
    purchasedAt: number; settledAt?: number; accountLoginId?: string;
};
export type EngineSnapshot = {
    markets: Market[]; ticks: Record<string, number>; configs: Record<AssassinBotId, BotConfig>;
    trades: TradeRecord[]; connected: boolean; scanning: boolean; message: string;
};
const IDS: AssassinBotId[] = ['over-under', 'even-odd', 'matches-differs', 'rise-fall'];
const STORAGE_KEY = 'mrta.assassin-super-bots.v3';
const DEFAULT_CONFIGS: Record<AssassinBotId, BotConfig> = {
    'over-under': { stake: 1, minScore: 90, maxTrades: 1, enabled: false },
    'even-odd': { stake: 1, minScore: 90, maxTrades: 1, enabled: false },
    'matches-differs': { stake: 1, minScore: 90, maxTrades: 1, enabled: false },
    'rise-fall': { stake: 1, minScore: 90, maxTrades: 1, enabled: false },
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
type PriceBar = { epoch: number; open: number; high: number; low: number; close: number };
type IndicatorPack = {
    direction: 'CALL' | 'PUT' | null; score: number; rsi: number; ema9: number; ema21: number; ema50: number;
    sma20: number; sma50: number; macd: number; signal: number; bollingerUpper: number; bollingerLower: number;
    stochastic: number; atr: number; adx: number; plusDI: number; minusDI: number; cci: number;
    williamsR: number; roc: number; momentum: number; ichimokuConversion: number; ichimokuBase: number;
    parabolicSar: number; detail: string;
};
const average = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
function emaSeries(values: number[], period: number) {
    if (!values.length) return [];
    const k = 2 / (period + 1);
    const result = [values[0]];
    for (let i = 1; i < values.length; i++) result.push(values[i] * k + result[i - 1] * (1 - k));
    return result;
}
function sma(values: number[], period: number) { return average(values.slice(-period)); }
function rsi(values: number[], period = 14) {
    if (values.length <= period) return 50;
    let gains = 0, losses = 0;
    for (let i = values.length - period; i < values.length; i++) {
        const change = values[i] - values[i - 1];
        if (change > 0) gains += change; else losses -= change;
    }
    if (!losses) return 100;
    if (!gains) return 0;
    const rs = gains / losses;
    return 100 - 100 / (1 + rs);
}
function calculateIndicators(input: PriceBar[]): IndicatorPack | null {
    const bars = input.slice(-120);
    if (bars.length < 30) return null;
    const closes = bars.map(bar => bar.close);
    const highs = bars.map(bar => bar.high);
    const lows = bars.map(bar => bar.low);
    const current = closes[closes.length - 1];
    const e9 = emaSeries(closes, 9), e12 = emaSeries(closes, 12), e21 = emaSeries(closes, 21), e26 = emaSeries(closes, 26), e50 = emaSeries(closes, 50);
    const macdLine = e12.map((value, i) => value - e26[i]);
    const macdSignal = emaSeries(macdLine, 9);
    const macd = macdLine[macdLine.length - 1] - macdSignal[macdSignal.length - 1];
    const mean20 = sma(closes, 20);
    const variance = average(closes.slice(-20).map(value => (value - mean20) ** 2));
    const std = Math.sqrt(variance);
    const high14 = Math.max(...highs.slice(-14)), low14 = Math.min(...lows.slice(-14));
    const stochastic = high14 === low14 ? 50 : (current - low14) / (high14 - low14) * 100;
    const trueRanges: number[] = [], plusMoves: number[] = [], minusMoves: number[] = [];
    for (let i = 1; i < bars.length; i++) {
        const up = highs[i] - highs[i - 1], down = lows[i - 1] - lows[i];
        plusMoves.push(up > down && up > 0 ? up : 0);
        minusMoves.push(down > up && down > 0 ? down : 0);
        trueRanges.push(Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1])));
    }
    const atr = average(trueRanges.slice(-14));
    const directionalIndex: number[] = [];
    let plusDI = 0, minusDI = 0;
    for (let end = Math.max(13, trueRanges.length - 14); end < trueRanges.length; end++) {
        const start = Math.max(0, end - 13);
        const trWindow = Math.max(1e-12, trueRanges.slice(start, end + 1).reduce((sum, value) => sum + value, 0));
        const plusWindow = plusMoves.slice(start, end + 1).reduce((sum, value) => sum + value, 0);
        const minusWindow = minusMoves.slice(start, end + 1).reduce((sum, value) => sum + value, 0);
        const pdi = plusWindow / trWindow * 100, mdi = minusWindow / trWindow * 100;
        plusDI = pdi; minusDI = mdi;
        directionalIndex.push(Math.abs(pdi - mdi) / Math.max(1e-12, pdi + mdi) * 100);
    }
    const adx = average(directionalIndex.slice(-14));
    const typical = bars.slice(-20).map(bar => (bar.high + bar.low + bar.close) / 3);
    const typicalMean = average(typical);
    const meanDeviation = average(typical.map(value => Math.abs(value - typicalMean)));
    const cci = meanDeviation ? (typical[typical.length - 1] - typicalMean) / (0.015 * meanDeviation) : 0;
    const williamsR = high14 === low14 ? -50 : (high14 - current) / (high14 - low14) * -100;
    const roc = closes.length > 10 && closes[closes.length - 11] !== 0 ? (current / closes[closes.length - 11] - 1) * 100 : 0;
    const momentum = current - (closes[closes.length - 11] || current);
    const conversionHigh = Math.max(...highs.slice(-9)), conversionLow = Math.min(...lows.slice(-9));
    const baseHigh = Math.max(...highs.slice(-26)), baseLow = Math.min(...lows.slice(-26));
    const ichimokuConversion = (conversionHigh + conversionLow) / 2;
    const ichimokuBase = (baseHigh + baseLow) / 2;
    // Standard acceleration-factor Parabolic SAR, calculated over the visible M1 bar window.
    let bullish = closes[1] >= closes[0], sar = bullish ? lows[0] : highs[0];
    let extreme = bullish ? highs[0] : lows[0], acceleration = 0.02;
    for (let i = 1; i < bars.length; i++) {
        sar = sar + acceleration * (extreme - sar);
        if (bullish) {
            sar = Math.min(sar, lows[i - 1], i > 1 ? lows[i - 2] : lows[i - 1]);
            if (lows[i] < sar) { bullish = false; sar = extreme; extreme = lows[i]; acceleration = 0.02; }
            else if (highs[i] > extreme) { extreme = highs[i]; acceleration = Math.min(0.2, acceleration + 0.02); }
        } else {
            sar = Math.max(sar, highs[i - 1], i > 1 ? highs[i - 2] : highs[i - 1]);
            if (highs[i] > sar) { bullish = true; sar = extreme; extreme = highs[i]; acceleration = 0.02; }
            else if (lows[i] < extreme) { extreme = lows[i]; acceleration = Math.min(0.2, acceleration + 0.02); }
        }
    }
    const relativeStrength = rsi(closes);
    const votes = [
        current >= e9[e9.length - 1] ? 1 : -1,
        e9[e9.length - 1] >= e21[e21.length - 1] ? 1 : -1,
        e21[e21.length - 1] >= e50[e50.length - 1] ? 1 : -1,
        macd >= 0 ? 1 : -1,
        relativeStrength >= 50 ? 1 : -1,
        stochastic >= 50 ? 1 : -1,
        plusDI >= minusDI ? 1 : -1,
        cci >= 0 ? 1 : -1,
        williamsR >= -50 ? 1 : -1,
        roc >= 0 ? 1 : -1,
        ichimokuConversion >= ichimokuBase ? 1 : -1,
        current >= sar ? 1 : -1,
    ];
    const net = votes.reduce((sum, vote) => sum + vote, 0);
    const bullishStructure = e9[e9.length - 1] > e21[e21.length - 1] && e21[e21.length - 1] > e50[e50.length - 1];
    const bearishStructure = e9[e9.length - 1] < e21[e21.length - 1] && e21[e21.length - 1] < e50[e50.length - 1];
    const bullishMomentum = relativeStrength >= 52 && relativeStrength <= 68 && plusDI > minusDI && macd > 0;
    const bearishMomentum = relativeStrength >= 32 && relativeStrength <= 48 && minusDI > plusDI && macd < 0;
    const direction = adx >= 25 && Math.abs(net) >= 9 && bullishStructure && net > 0 && bullishMomentum
        ? 'CALL'
        : adx >= 25 && Math.abs(net) >= 9 && bearishStructure && net < 0 && bearishMomentum ? 'PUT' : null;
    // The score is a confluence-quality heuristic, not a win probability.
    const score = Math.min(99, Math.round(55 + Math.abs(net) * 3.5 + Math.min(10, adx * 0.25)));
    const detail = [
        `M1 RSI14 ${round(relativeStrength, 1)}`, `EMA9/21/50 ${round(e9[e9.length - 1], 5)}/${round(e21[e21.length - 1], 5)}/${round(e50[e50.length - 1], 5)}`,
        `SMA20/50 ${round(sma(closes, 20), 5)}/${round(sma(closes, 50), 5)}`, `MACD ${round(macd, 6)}`,
        `Bollinger ${round(mean20 - 2 * std, 5)}–${round(mean20 + 2 * std, 5)}`, `Stochastic ${round(stochastic, 1)}`,
        `ATR14 ${round(atr, 6)}`, `ADX14 ${round(adx, 1)} +DI ${round(plusDI, 1)} -DI ${round(minusDI, 1)}`,
        `CCI20 ${round(cci, 1)}`, `Williams %R ${round(williamsR, 1)}`, `ROC10 ${round(roc, 3)}%`,
        `Momentum10 ${round(momentum, 6)}`, `Ichimoku ${round(ichimokuConversion, 5)}/${round(ichimokuBase, 5)}`,
        `Parabolic SAR ${round(sar, 5)}`,
    ].join('; ');
    return {
        direction, score, rsi: round(relativeStrength, 1), ema9: round(e9[e9.length - 1], 6),
        ema21: round(e21[e21.length - 1], 6), ema50: round(e50[e50.length - 1], 6),
        sma20: round(sma(closes, 20), 6), sma50: round(sma(closes, 50), 6), macd: round(macd, 8),
        signal: round(macdSignal[macdSignal.length - 1], 8), bollingerUpper: round(mean20 + 2 * std, 6),
        bollingerLower: round(mean20 - 2 * std, 6), stochastic: round(stochastic, 2), atr: round(atr, 8),
        adx: round(adx, 2), plusDI: round(plusDI, 2), minusDI: round(minusDI, 2), cci: round(cci, 2),
        williamsR: round(williamsR, 2), roc: round(roc, 4), momentum: round(momentum, 8),
        ichimokuConversion: round(ichimokuConversion, 6), ichimokuBase: round(ichimokuBase, 6),
        parabolicSar: round(sar, 6), detail,
    };
}
function analyseDigits(ticks: number[], decimals: number, botId: AssassinBotId, recentTicks: number[]) {
    // Compare a broad 240-tick sample with the latest 60 ticks. These are
    // descriptive filters, not predictions: digit outcomes remain stochastic.
    const digits = ticks.slice(-240).map(value => lastDigit(value, decimals));
    const recent = recentTicks.slice(-60).map(value => lastDigit(value, decimals));
    if (digits.length < 100 || recent.length < 30) return null;
    const counts = Array.from({ length: 10 }, (_, digit) => digits.filter(value => value === digit).length);
    const recentCounts = Array.from({ length: 10 }, (_, digit) => recent.filter(value => value === digit).length);
    const z = (successes: number, n: number, baseline: number) => {
        const p = successes / n;
        return (p - baseline) / Math.sqrt(Math.max(1e-9, baseline * (1 - baseline) / n));
    };
    const agreementBonus = 2;
    if (botId === 'over-under' || botId === 'even-odd') {
        const predicate = botId === 'over-under' ? (digit: number) => digit >= 5 : (digit: number) => digit % 2 === 0;
        const broadHits = digits.filter(predicate).length;
        const recentHits = recent.filter(predicate).length;
        const broadRate = broadHits / digits.length;
        const recentRate = recentHits / recent.length;
        const baseline = 0.5;
        const broadDirection = broadRate >= baseline ? 1 : -1;
        const recentDirection = recentRate >= baseline ? 1 : -1;
        if (broadDirection !== recentDirection) return null;
        const broadZ = Math.abs(z(broadHits, digits.length, baseline));
        const recentZ = Math.abs(z(recentHits, recent.length, baseline));
        const evidence = Math.min(broadZ, recentZ);
        if (evidence < 2.5) return null;
        const isHigh = broadDirection > 0;
        const type: ContractType = botId === 'over-under'
            ? (isHigh ? 'DIGITOVER' : 'DIGITUNDER')
            : (isHigh ? 'DIGITEVEN' : 'DIGITODD');
        const score = Math.min(99, Math.round(80 + evidence * 4));
        return {
            type,
            ...(botId === 'over-under' ? { barrier: isHigh ? '4' : '5' } : {}),
            score,
            detail: `${botId === 'over-under' ? 'Over-4' : 'Even'} rate broad/recent ${round(broadRate * 100, 1)}%/${round(recentRate * 100, 1)}%; z-evidence ${round(broadZ, 2)}/${round(recentZ, 2)} across ${digits.length}/${recent.length} ticks; windows agree`,
        };
    }

    const broadOrder = counts.map((count, digit) => ({ digit, count })).sort((a, b) => a.count - b.count);
    const recentOrder = recentCounts.map((count, digit) => ({ digit, count })).sort((a, b) => a.count - b.count);
    const commonDigit = broadOrder[9].digit;
    const rareDigit = broadOrder[0].digit;
    const recentCommon = recentOrder[9].digit;
    const recentRare = recentOrder[0].digit;
    // Match is considered only when the same digit is unusually common in both windows.
    if (commonDigit === recentCommon) {
        const broadZ = z(counts[commonDigit], digits.length, 0.1);
        const recentZ = z(recentCounts[commonDigit], recent.length, 0.1);
        const evidence = Math.min(broadZ, recentZ);
        if (evidence >= 3.0) {
            return {
                type: 'DIGITMATCH' as ContractType, barrier: String(commonDigit),
                score: Math.min(99, Math.round(80 + evidence * 4)),
                detail: `Digit ${commonDigit} is elevated in both broad/recent samples; frequency ${round(counts[commonDigit] / digits.length * 100, 1)}%/${round(recentCounts[commonDigit] / recent.length * 100, 1)}%; z-evidence ${round(broadZ, 2)}/${round(recentZ, 2)}`,
            };
        }
    }
    // Differs is considered only when the same digit is unusually rare in both windows.
    if (rareDigit === recentRare) {
        const broadZ = z(digits.length - counts[rareDigit], digits.length, 0.9);
        const recentZ = z(recent.length - recentCounts[rareDigit], recent.length, 0.9);
        const evidence = Math.min(broadZ, recentZ);
        if (evidence >= 1.2) {
            return {
                type: 'DIGITDIFF' as ContractType, barrier: String(rareDigit),
                score: Math.min(95, Math.round(72 + evidence * 5 + agreementBonus)),
                detail: `Digit ${rareDigit} is rare in both broad/recent samples; frequency ${round(counts[rareDigit] / digits.length * 100, 1)}%/${round(recentCounts[rareDigit] / recent.length * 100, 1)}%; z-evidence ${round(broadZ, 2)}/${round(recentZ, 2)}`,
            };
        }
    }
    return null;
}

export class AssassinSuperBotsEngine {
    private markets: Market[] = [];
    private ticks = new Map<string, number[]>();
    private tickTimes = new Map<string, number[]>();
    private bars = new Map<string, PriceBar[]>();
    private scanTimers = new Map<AssassinBotId, ReturnType<typeof setTimeout>>();
    private uiEmitTimer: ReturnType<typeof setTimeout> | null = null;
    private configs = { ...DEFAULT_CONFIGS };
    private trades: TradeRecord[] = [];
    private tickSubscription: any = null;
    private contractSubscription: any = null;
    private contractApi: any = null;
    private reconciledLoginId = '';
    private listeners = new Set<(snapshot: EngineSnapshot) => void>();
    private inFlight = new Set<string>();
    private lastSignalKey = new Map<AssassinBotId, string>();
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
        IDS.forEach(id => { this.configs[id] = { ...this.configs[id], minScore: Math.max(90, safeNumber(this.configs[id].minScore, 90)) }; });
        this.trades = (stored.trades || []).slice(0, 500);
        IDS.forEach(id => { this.configs[id] = { ...DEFAULT_CONFIGS[id], ...(stored.configs?.[id] || {}), minScore: Math.max(90, safeNumber(stored.configs?.[id]?.minScore, 90)), enabled: false }; });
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
    resetTradeHistory() {
        // Keep OPEN contracts so their Deriv settlement events can still be reconciled.
        const openContracts = this.trades.filter(trade => trade.status === 'OPEN');
        this.trades = openContracts;
        this.message = openContracts.length
            ? `Settled trade history and performance statistics reset to 00. ${openContracts.length} open contract(s) were retained for settlement tracking.`
            : 'Trade history and performance statistics reset to 00.';
        this.emit();
    }
    updateConfig(id: AssassinBotId, patch: Partial<BotConfig>) {
        const next = { ...this.configs[id], ...patch };
        next.stake = Math.max(0.35, Math.min(100, safeNumber(next.stake, 1)));
        next.minScore = Math.max(90, Math.min(99, safeNumber(next.minScore, 90)));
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
        this.tickTimes = new Map(this.markets.map(market => [market.symbol, []]));
        this.bars = new Map(this.markets.map(market => [market.symbol, []]));
        this.tickSubscription = api_base.api!.onMessage().subscribe(({ data }: any) => {
            if (data?.msg_type === 'tick' && data.tick?.symbol) this.onTick(data.tick);
        });
        this.ensureContractListener();
        this.connected = true; this.started = true;
        this.message = 'Subscribing to live ticks across all 13 verified Volatility markets…'; this.emit();
        const historyJobs = this.markets.map(async market => {
            try {
                const [candleResponse, tickResponse]: any[] = await Promise.all([
                    doUntilDone(() => api_base.api!.send({ ticks_history: market.symbol, adjust_start_time: 1, count: 80, end: 'latest', granularity: 60, style: 'candles' }), [], api_base),
                    doUntilDone(() => api_base.api!.send({ ticks_history: market.symbol, adjust_start_time: 1, count: 240, end: 'latest', style: 'ticks' }), [], api_base),
                ]);
                const seededBars: PriceBar[] = (candleResponse?.candles || []).map((bar: any) => ({ epoch: safeNumber(bar.epoch), open: safeNumber(bar.open), high: safeNumber(bar.high), low: safeNumber(bar.low), close: safeNumber(bar.close) })).filter((bar: PriceBar) => bar.epoch && bar.close > 0);
                if (seededBars.length) this.bars.set(market.symbol, seededBars.slice(-120));
                const history = tickResponse?.history;
                if (history?.prices?.length && history?.times?.length) {
                    const pairs = history.prices.map((price: any, index: number) => ({ quote: safeNumber(price, NaN), time: safeNumber(history.times[index]) * 1000 })).filter((item: any) => Number.isFinite(item.quote) && item.time > 0);
                    const liveQuotes = this.ticks.get(market.symbol) || [];
                    const liveTimes = this.tickTimes.get(market.symbol) || [];
                    const merged = [...pairs, ...liveQuotes.map((quote, index) => ({ quote, time: liveTimes[index] || Date.now() }))].sort((a, b) => a.time - b.time).slice(-500);
                    this.ticks.set(market.symbol, merged.map(item => item.quote));
                    this.tickTimes.set(market.symbol, merged.map(item => item.time));
                }
            } catch (error: any) {
                this.message = `History warm-up unavailable for ${market.display_name}; live feed will warm indicators: ${error?.error?.message || error.message || 'history request failed'}`;
                this.emit();
            }
        });
        this.tickRequests = this.markets.map(async market => {
            try {
                const response: any = await doUntilDone(() => api_base.api!.send({ ticks: market.symbol, subscribe: 1 }), [], api_base);
                const subscriptionId = response?.subscription?.id;
                if (subscriptionId) this.tickSubscriptionIds.push(String(subscriptionId));
                if (response?.tick) this.onTick(response.tick);
            } catch (error: any) {
                const code = String(error?.error?.code || error?.code || '');
                const detail = String(error?.error?.message || error?.message || 'subscription failed');
                // Deriv can reject a second ticks subscription when another module already
                // owns that symbol's stream on the shared WebSocket. The engine's shared
                // onMessage listener still receives that existing stream, so treat this
                // specific response as reusable instead of aborting all 13 market feeds.
                if (/already.?subscribed/i.test(detail) || /already.?subscribed/i.test(code)) {
                    this.message = `Reusing existing Deriv tick stream for ${market.display_name}; continuing market-feed startup.`;
                    this.emit();
                    return;
                }
                this.message = `Market feed error (${market.display_name}): ${detail}`; this.emit();
                throw error;
            }
        });
        try { await Promise.all(this.tickRequests); } catch (error) { this.stopMarketFeed(); throw error; }
        await Promise.allSettled(historyJobs);
        this.message = 'Live M1 candles and tick history loaded. Scanning all verified markets for the strongest signal.'; this.emit();
    }
    private stopMarketFeed() {
        this.tickSubscription?.unsubscribe?.(); this.tickSubscription = null;
        this.tickSubscriptionIds.forEach(id => { if (api_base.api) void doUntilDone(() => api_base.api!.send({ forget: id }), [], api_base).catch(() => undefined); });
        this.tickSubscriptionIds = [];
        this.scanTimers.forEach(timer => clearTimeout(timer)); this.scanTimers.clear();
        if (this.uiEmitTimer) { clearTimeout(this.uiEmitTimer); this.uiEmitTimer = null; }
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
        const epochMs = safeNumber(tick.epoch, Date.now() / 1000) * 1000;
        const values = this.ticks.get(symbol) || [];
        const times = this.tickTimes.get(symbol) || [];
        values.push(quote); times.push(epochMs);
        if (values.length > 500) { values.shift(); times.shift(); }
        this.ticks.set(symbol, values); this.tickTimes.set(symbol, times);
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
        }, 120);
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
        const performanceBlock = this.performanceBlockReason(id);
        if (performanceBlock) {
            this.configs = { ...this.configs, [id]: { ...this.configs[id], enabled: false } };
            this.message = `${id} stopped by the performance guard. ${performanceBlock}`;
            this.emit();
            return;
        }
        const now = Date.now();
        const openCount = this.trades.filter(trade => trade.botId === id && trade.status === 'OPEN').length;
        if (openCount >= config.maxTrades || this.trades.filter(trade => trade.status === 'OPEN').length >= 4) return;
        const candidates: { market: Market; signal: any; quotes: number[]; score: number }[] = [];
        for (const market of this.markets) {
            const allQuotes = this.ticks.get(market.symbol) || [];
            const allTimes = this.tickTimes.get(market.symbol) || [];
            const oneMinute = allQuotes.map((quote, index) => ({ quote, time: allTimes[index] || 0 }))
                .filter(item => item.time >= now - 60000 && item.time <= now + 1000).map(item => item.quote);
            const bars = this.bars.get(market.symbol) || [];
            const latestBar = bars[bars.length - 1];
            const indicators = calculateIndicators(bars);
            if (!indicators || !latestBar || latestBar.epoch * 1000 < now - 120000) continue;
            let signal: any;
            if (id === 'rise-fall') {
                if (!indicators.direction || indicators.score < config.minScore) continue;
                signal = { type: indicators.direction as ContractType, score: indicators.score, detail: indicators.detail };
            } else {
                if (oneMinute.length < 20) continue;
                signal = analyseDigits(allQuotes, market.pip_size, id, oneMinute);
                if (!signal) continue;
                // Price indicators are a market-regime filter, not a claim that price trends predict random last digits.
                const regimeQuality = indicators.score;
                signal.score = Math.round(signal.score * 0.8 + regimeQuality * 0.2);
                signal.detail += `; M1 regime filter: ${indicators.detail}`;
            }
            if (signal.score >= config.minScore) candidates.push({ market, signal, quotes: allQuotes.slice(-80), score: signal.score });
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
            if (!login || login !== this.accountLoginId || !api_base.api || !api_base.is_authorized || api_base.api.connection.readyState !== 1) {
                throw new Error('Deriv account or connection changed before purchase; order blocked.');
            }
            this.message = `Strongest signal found: ${best.signal.type} on ${best.market.display_name} (score ${best.score}). Sending Deriv proposal and purchase…`;
            this.emit(false);
            await this.executeTrade(id, best.market, best.signal, config.stake, signalKey);
        } catch (error: any) {
            this.message = `Order failed on ${best.market.display_name}: ${error?.error?.message || error.message || 'Deriv proposal or purchase failed'}`;
        } finally {
            this.inFlight.delete(id);
            this.emit();
        }
    }
    private async executeTrade(id: AssassinBotId, market: Market, signal: { type: ContractType; barrier?: string; score: number; detail: string }, stake: number, signalKey: string) {
        const authenticatedLogin = String((api_base.account_info as any)?.loginid || '');
        if (!authenticatedLogin || authenticatedLogin !== this.accountLoginId) throw new Error('Deriv account changed during execution; order blocked.');
        const isReal = !isDemoAccount(authenticatedLogin);
        if (isReal && !this.liveUnlocked) throw new Error('Live trading is locked.');
        if (isReal && stake > this.balance * 0.02) throw new Error('Stake exceeds the 2% per-trade live risk cap for this account balance.');
        if (!api_base.api || !api_base.is_authorized) throw new Error('Deriv authorization was lost.');
        const request: any = {
            proposal: 1, amount: stake, basis: 'stake', contract_type: signal.type,
            currency: this.currency, duration: id === 'rise-fall' ? 1 : 1,
            duration_unit: id === 'rise-fall' ? 'm' : 't', underlying_symbol: market.symbol,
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
            status: 'OPEN', purchasedAt: Date.now(), accountLoginId: authenticatedLogin,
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
