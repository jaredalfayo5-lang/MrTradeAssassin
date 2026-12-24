/**
 * Read-only multi-market Deriv feed for the 15 independent specialists.
 * All active symbols are subscribed through one array subscription. Initial
 * history is warmed with bounded concurrency to avoid flooding the socket.
 */
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import { appendSuperAITick, updateSuperAIMarketData } from '@/services/super-ai-engine';

export type IndependentDerivMarket = { symbol: string; display_name: string; market: string; submarket: string; pip_size: number };
let catalogPromise: Promise<IndependentDerivMarket[]> | null = null;
let listener: any = null;
let subscriptionId = '';
const watchedSymbols = new Set<string>();
const tickObservers = new Set<(symbol: string, quote: number, tickTime: number) => void>();
// Deriv tick.epoch is second-resolution; use a monotonic local receive time so
// distinct ticks arriving within the same second are never discarded.
let lastReceivedTickAt = 0;
const nextReceivedTickAt = (): number => {
    lastReceivedTickAt = Math.max(Date.now(), lastReceivedTickAt + 1);
    return lastReceivedTickAt;
};

/** Subscribe to every accepted live tick from the multi-market feed. */
export function subscribeIndependentDerivTickObserver(observer: (symbol: string, quote: number, tickTime: number) => void): () => void {
    tickObservers.add(observer);
    return () => { tickObservers.delete(observer); };
}
let warmPromise: Promise<void> | null = null;

const decimalsFromPip = (value: unknown): number => {
    const pip = Number(value);
    if (!Number.isFinite(pip) || pip <= 0) return 2;
    return pip < 1 ? Math.max(0, Math.min(10, Math.round(-Math.log10(pip)))) : Math.max(0, Math.min(10, Math.round(pip)));
};

export async function discoverIndependentDerivMarkets(): Promise<IndependentDerivMarket[]> {
    if (catalogPromise) return catalogPromise;
    catalogPromise = (async () => {
        if (!api_base.api || !api_base.is_authorized) throw new Error('Authorize your Deriv account to load available markets.');
        const response: any = await doUntilDone(() => api_base.api!.send({ active_symbols: 'brief' }), [], api_base);
        if (response?.error) throw new Error(response.error.message || 'Deriv market catalogue is unavailable.');
        const unique = new Map<string, IndependentDerivMarket>();
        for (const item of response?.active_symbols || []) {
            const symbol = String(item?.underlying_symbol || item?.symbol || '');
            if (!symbol || item?.is_trading_suspended) continue;
            const market = String(item?.market || item?.market_display_name || 'Other');
            const submarket = String(item?.submarket || item?.submarket_display_name || '');
            const name = String(item?.underlying_symbol_name || item?.display_name || symbol);
            if (!unique.has(symbol)) unique.set(symbol, { symbol, display_name: name, market, submarket, pip_size: decimalsFromPip(item?.pip_size ?? item?.pip) });
        }
        return Array.from(unique.values()).sort((a, b) => a.market.localeCompare(b.market) || a.display_name.localeCompare(b.display_name));
    })().catch(error => { catalogPromise = null; throw error; });
    return catalogPromise;
}

async function warmMarketHistory(markets: IndependentDerivMarket[]): Promise<void> {
    let cursor = 0;
    const worker = async () => {
        while (cursor < markets.length) {
            const market = markets[cursor++];
            try {
                const history: any = await doUntilDone(
                    () => api_base.api!.send({ ticks_history: market.symbol, adjust_start_time: 1, count: 5000, end: 'latest', style: 'ticks' }),
                    [], api_base
                );
                if (history?.error) continue;
                const prices = history?.history?.prices;
                if (Array.isArray(prices)) {
                    const valid = prices.map(Number).filter((value: number) => Number.isFinite(value) && value > 0);
                    if (valid.length >= 20) updateSuperAIMarketData(market.symbol, valid, market.pip_size);
                }
            } catch {
                // A single unavailable market must not stop the remaining catalogue.
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(3, markets.length) }, worker));
}

export async function watchIndependentDerivMarkets(markets: IndependentDerivMarket[]): Promise<void> {
    if (!api_base.api || !api_base.is_authorized) throw new Error('Deriv authorization is required for live specialist analysis.');
    const unique = Array.from(new Map(markets.filter(item => item.symbol).map(item => [item.symbol, item])).values());
    if (!unique.length) throw new Error('No active Deriv markets were returned.');
    const added = unique.filter(item => !watchedSymbols.has(item.symbol));
    if (!listener) {
        listener = api_base.api.onMessage().subscribe(({ data }: any) => {
            if (data?.msg_type !== 'tick' || !data?.tick?.symbol) return;
            const symbol = String(data.tick.symbol);
            if (!watchedSymbols.has(symbol)) return;
            const quote = Number(data.tick.quote);
            if (!Number.isFinite(quote) || quote <= 0) return;
            const tickTime = nextReceivedTickAt();
            appendSuperAITick(symbol, quote, undefined, tickTime);
            tickObservers.forEach(observer => { try { observer(symbol, quote, tickTime); } catch { /* isolate observer failures */ } });
        });
    }
    added.forEach(item => watchedSymbols.add(item.symbol));
    if (added.length && !subscriptionId) {
        const response: any = await doUntilDone(
            () => api_base.api!.send({ ticks: unique.map(item => item.symbol), subscribe: 1 }),
            [], api_base
        );
        if (response?.error) {
            added.forEach(item => watchedSymbols.delete(item.symbol));
            throw new Error(response.error.message || 'Multi-market tick subscription failed.');
        }
        subscriptionId = String(response?.subscription?.id || '');
        if (response?.tick?.symbol) {
            const tick = response.tick;
            const quote = Number(tick.quote);
            if (Number.isFinite(quote) && quote > 0) appendSuperAITick(String(tick.symbol), quote, undefined, nextReceivedTickAt());
        }
    } else if (added.length && subscriptionId) {
        const response: any = await doUntilDone(
            () => api_base.api!.send({ ticks: added.map(item => item.symbol), subscribe: 1 }),
            [], api_base
        );
        if (response?.error) {
            added.forEach(item => watchedSymbols.delete(item.symbol));
            throw new Error(response.error.message || 'Additional market subscriptions failed.');
        }
    }
    if (added.length) {
        const batch = added.slice();
        warmPromise = (warmPromise || Promise.resolve()).then(() => warmMarketHistory(batch));
        await warmPromise;
    }
}

/** Backwards-compatible single-market entry point. */
export async function watchIndependentDerivMarket(symbol: string): Promise<void> {
    const catalog = await discoverIndependentDerivMarkets();
    const market = catalog.find(item => item.symbol === symbol);
    if (!market) throw new Error(`Market ${symbol} is not in the active Deriv catalogue.`);
    await watchIndependentDerivMarkets([market]);
}

export function getIndependentDerivFeedStatus() {
    return { subscribedMarkets: watchedSymbols.size, subscriptionActive: Boolean(subscriptionId) };
}
