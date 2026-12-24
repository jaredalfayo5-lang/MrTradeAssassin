/**
 * On-demand, read-only Deriv market feed for the 15 independent specialists.
 * It discovers the full active-symbol catalogue but subscribes only to the
 * market currently selected in the analysis panel to avoid flooding the socket.
 */
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import { appendSuperAITick, updateSuperAIMarketData } from '@/services/super-ai-engine';

export type IndependentDerivMarket = { symbol: string; display_name: string; market: string; submarket: string; pip_size: number };
let catalogPromise: Promise<IndependentDerivMarket[]> | null = null;
let activeSymbol = '';
let tickListener: any = null;
let subscriptionId = '';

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
            const market = String(item?.market_display_name || item?.market || 'Other');
            const submarket = String(item?.submarket_display_name || item?.submarket || '');
            const name = String(item?.underlying_symbol_name || item?.display_name || symbol);
            if (!unique.has(symbol)) unique.set(symbol, { symbol, display_name: name, market, submarket, pip_size: decimalsFromPip(item?.pip_size ?? item?.pip) });
        }
        return Array.from(unique.values()).sort((a, b) => a.market.localeCompare(b.market) || a.display_name.localeCompare(b.display_name));
    })().catch(error => { catalogPromise = null; throw error; });
    return catalogPromise;
}

export async function watchIndependentDerivMarket(symbol: string): Promise<void> {
    if (!symbol) return;
    if (!api_base.api || !api_base.is_authorized) throw new Error('Deriv authorization is required for live specialist analysis.');
    if (activeSymbol === symbol && tickListener) return;
    if (subscriptionId) {
        const oldId = subscriptionId;
        subscriptionId = '';
        void doUntilDone(() => api_base.api!.send({ forget: oldId }), [], api_base).catch(() => undefined);
    }
    activeSymbol = symbol;
    if (tickListener) tickListener.unsubscribe();
    tickListener = api_base.api.onMessage().subscribe(({ data }: any) => {
        if (data?.msg_type !== 'tick' || data?.tick?.symbol !== activeSymbol) return;
        const tick = data.tick;
        const epochMs = Number(tick.epoch) * 1000;
        appendSuperAITick(activeSymbol, Number(tick.quote), undefined, Number.isFinite(epochMs) ? epochMs : Date.now());
    });

    const history: any = await doUntilDone(() => api_base.api!.send({ ticks_history: symbol, adjust_start_time: 1, count: 5000, end: 'latest', style: 'ticks' }), [], api_base);
    if (history?.error) throw new Error(history.error.message || 'Market history could not be loaded.');
    const prices = history?.history?.prices;
    if (Array.isArray(prices) && prices.length) {
        const decimals = (await discoverIndependentDerivMarkets()).find(item => item.symbol === symbol)?.pip_size ?? 2;
        updateSuperAIMarketData(symbol, prices.map(Number).filter(Number.isFinite), decimals);
    }
    const response: any = await doUntilDone(() => api_base.api!.send({ ticks: symbol, subscribe: 1 }), [], api_base);
    if (response?.error && !/already.?subscribed/i.test(String(response.error.message || ''))) {
        throw new Error(response.error.message || 'Live market subscription failed.');
    }
    subscriptionId = String(response?.subscription?.id || '');
    if (response?.tick) {
        const tick = response.tick;
        appendSuperAITick(symbol, Number(tick.quote), undefined, Number(tick.epoch) * 1000 || Date.now());
    }
}
