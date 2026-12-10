import { useCallback, useEffect, useRef, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { analyzeMarketWindow, MarketSetup, MarketTick, rankMarketSetups } from '@/services/market-scanner.service';
import './market-scanner.scss';

type ActiveSymbol = {
    symbol?: string;
    display_name?: string;
    market?: string;
    submarket?: string;
};

const MAX_MARKETS = 10;
const HISTORY_COUNT = 120;

const getScannerSymbols = (symbols: ActiveSymbol[]) =>
    symbols
        .filter(item => {
            const descriptor = [item.market, item.submarket, item.symbol, item.display_name].join(' ').toLowerCase();
            return Boolean(item.symbol) && /synthetic|derived|volatility|random_index|crash|boom|step index|jump index/.test(descriptor);
        })
        .filter((item, index, all) => all.findIndex(candidate => candidate.symbol === item.symbol) === index)
        .slice(0, MAX_MARKETS);

const MarketScanner = () => {
    const [isScanning, setIsScanning] = useState(false);
    const [setups, setSetups] = useState<MarketSetup[]>([]);
    const [status, setStatus] = useState('Ready to scan Deriv synthetic markets.');
    const [error, setError] = useState('');
    const [lastUpdated, setLastUpdated] = useState<number | null>(null);
    const subscriptionIds = useRef<string[]>([]);
    const messageSubscription = useRef<{ unsubscribe?: () => void } | null>(null);
    const tickWindows = useRef<Map<string, MarketTick[]>>(new Map());
    const session = useRef(0);
    const running = useRef(false);

    const stopScan = useCallback(() => {
        session.current += 1;
        running.current = false;
        setIsScanning(false);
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
        setStatus('Scanner paused. Existing DBot and chart subscriptions are left untouched.');
    }, []);

    const startScan = useCallback(async () => {
        if (running.current) return;
        if (!api_base.api) {
            setError('Deriv market connection is not ready. Reopen the dashboard and try again.');
            setStatus('Waiting for Deriv connection.');
            return;
        }

        const currentSession = ++session.current;
        running.current = true;
        tickWindows.current.clear();
        subscriptionIds.current = [];
        setSetups([]);
        setError('');
        setIsScanning(true);
        setStatus('Loading available synthetic markets…');

        try {
            const symbolsResponse = await api_base.api.send({ active_symbols: 'brief' });
            if (currentSession !== session.current) return;
            if (symbolsResponse?.error) throw new Error(symbolsResponse.error.message || 'Unable to load active markets.');

            const symbols = getScannerSymbols((symbolsResponse?.active_symbols || []) as ActiveSymbol[]);
            if (symbols.length === 0) {
                throw new Error('No eligible synthetic markets were returned by Deriv.');
            }

            messageSubscription.current = api_base.api.onMessage().subscribe(({ data }: { data: any }) => {
                if (currentSession !== session.current || data?.msg_type !== 'tick' || !data.tick?.symbol) return;
                const symbol = String(data.tick.symbol);
                const current = tickWindows.current.get(symbol);
                if (!current) return;
                const next = [...current, { epoch: Number(data.tick.epoch), quote: Number(data.tick.quote) }].slice(-HISTORY_COUNT);
                tickWindows.current.set(symbol, next);
                const meta = symbols.find(item => item.symbol === symbol);
                const nextSetup = analyzeMarketWindow(symbol, meta?.display_name || symbol, next);
                if (nextSetup) {
                    const currentSetups = [...tickWindows.current.entries()]
                        .map(([key, ticks]) => {
                            const symbolMeta = symbols.find(item => item.symbol === key);
                            return analyzeMarketWindow(key, symbolMeta?.display_name || key, ticks);
                        })
                        .filter((item): item is MarketSetup => item !== null);
                    setSetups(rankMarketSetups(currentSetups));
                    setLastUpdated(Date.now());
                }
            });

            setStatus(`Connecting to ${symbols.length} synthetic markets…`);
            for (const item of symbols) {
                if (currentSession !== session.current) break;
                const symbol = String(item.symbol);
                try {
                    const response = await api_base.api.send({
                        ticks_history: symbol,
                        count: HISTORY_COUNT,
                        end: 'latest',
                        style: 'ticks',
                        subscribe: 1,
                    });
                    if (currentSession !== session.current) {
                        const lateId = response?.subscription?.id;
                        if (lateId) void api_base.api.forget(lateId);
                        break;
                    }
                    if (response?.error) continue;
                    const history = response?.history;
                    const prices = Array.isArray(history?.prices) ? history.prices : [];
                    const times = Array.isArray(history?.times) ? history.times : [];
                    const ticks = prices.map((quote: number, index: number) => ({
                        quote: Number(quote),
                        epoch: Number(times[index]),
                    })).filter((tick: MarketTick) => Number.isFinite(tick.quote) && Number.isFinite(tick.epoch));
                    tickWindows.current.set(symbol, ticks.slice(-HISTORY_COUNT));
                    const subscriptionId = response?.subscription?.id;
                    if (subscriptionId) subscriptionIds.current.push(String(subscriptionId));
                } catch (marketError) {
                    console.warn(`Market scanner could not subscribe to ${symbol}:`, marketError);
                }
            }

            if (currentSession !== session.current) return;
            const initialSetups = symbols
                .map(item => analyzeMarketWindow(String(item.symbol), item.display_name || String(item.symbol), tickWindows.current.get(String(item.symbol)) || []))
                .filter((item): item is MarketSetup => item !== null);
            setSetups(rankMarketSetups(initialSetups));
            setLastUpdated(Date.now());
            setStatus(`Scanning ${symbols.length} synthetic markets in read-only mode.`);
            if (initialSetups.length === 0) {
                setStatus('Connected. Waiting for enough tick samples to calculate market conditions.');
            }
        } catch (scanError) {
            if (currentSession !== session.current) return;
            running.current = false;
            setIsScanning(false);
            setError(scanError instanceof Error ? scanError.message : 'Market scanner failed to start.');
            setStatus('Scanner could not start.');
            messageSubscription.current?.unsubscribe?.();
            messageSubscription.current = null;
            const partialIds = [...subscriptionIds.current];
            subscriptionIds.current = [];
            if (api_base.api) {
                partialIds.forEach(id => {
                    try {
                        void api_base.api.forget(id);
                    } catch (forgetError) {
                        console.warn('Market scanner partial subscription cleanup failed:', forgetError);
                    }
                });
            }
        }
    }, []);

    useEffect(() => () => {
        session.current += 1;
        running.current = false;
        messageSubscription.current?.unsubscribe?.();
        const ids = [...subscriptionIds.current];
        subscriptionIds.current = [];
        if (api_base.api) ids.forEach(id => {
            try { void api_base.api.forget(id); } catch { /* Best-effort cleanup for this module's own subscriptions. */ }
        });
    }, []);

    const rankedSetups = rankMarketSetups(setups);
    const updatedLabel = lastUpdated ? new Date(lastUpdated).toLocaleTimeString() : '—';

    return (
        <section className='market-scanner'>
            <header className='market-scanner__header'>
                <div>
                    <p className='market-scanner__eyebrow'>TRADE ASSASSIN INTELLIGENCE</p>
                    <h2>AI Market Scanner 1.0</h2>
                    <p className='market-scanner__subtitle'>Live synthetic-market monitoring, statistical context and ranked market conditions.</p>
                </div>
                <div className='market-scanner__actions'>
                    {!isScanning ? (
                        <button className='market-scanner__button market-scanner__button--primary' onClick={startScan} type='button'>Start scanning</button>
                    ) : (
                        <button className='market-scanner__button market-scanner__button--stop' onClick={stopScan} type='button'>Pause scanner</button>
                    )}
                </div>
            </header>

            <div className='market-scanner__notice'>
                <strong>READ-ONLY INTELLIGENCE</strong>
                <span>This scanner does not buy, sell, change account settings or control DBot. Scores are heuristic market descriptors, not probabilities or guaranteed predictions.</span>
            </div>

            <div className='market-scanner__metrics'>
                <div><span>Markets monitored</span><strong>{rankedSetups.length}</strong></div>
                <div><span>Top setup score</span><strong>{rankedSetups[0]?.score ?? '—'}{rankedSetups.length ? '/100' : ''}</strong></div>
                <div><span>Scanner status</span><strong className={isScanning ? 'is-live' : ''}>{isScanning ? 'LIVE' : 'PAUSED'}</strong></div>
                <div><span>Last update</span><strong>{updatedLabel}</strong></div>
            </div>

            <div className='market-scanner__panel'>
                <div className='market-scanner__panel-heading'>
                    <div><h3>Market opportunity ranking</h3><p>Ranked by trend alignment, short-term momentum and observed tick consistency.</p></div>
                    <span>{rankedSetups.length} / {MAX_MARKETS} markets</span>
                </div>
                {error && <div className='market-scanner__error' role='alert'>{error}</div>}
                {rankedSetups.length > 0 ? (
                    <div className='market-scanner__table-wrap'>
                        <table className='market-scanner__table'>
                            <thead><tr><th>Market</th><th>Trend</th><th>Change</th><th>Momentum</th><th>Tick volatility</th><th>Score</th><th>Quality</th></tr></thead>
                            <tbody>
                                {rankedSetups.map(item => (
                                    <tr key={item.symbol}>
                                        <td><strong>{item.displayName}</strong><small>{item.symbol} · {item.samples} ticks</small></td>
                                        <td><span className={`market-scanner__trend market-scanner__trend--${item.trend.toLowerCase()}`}>{item.trend}</span></td>
                                        <td className={item.changePct >= 0 ? 'positive' : 'negative'}>{item.changePct >= 0 ? '+' : ''}{item.changePct.toFixed(3)}%</td>
                                        <td>{item.momentumPct >= 0 ? '+' : ''}{item.momentumPct.toFixed(3)}%</td>
                                        <td>{item.volatilityPct.toFixed(4)}%</td>
                                        <td><strong>{item.score}/100</strong></td>
                                        <td><span className={`market-scanner__quality market-scanner__quality--${item.quality.toLowerCase()}`}>{item.quality}</span></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <div className='market-scanner__empty'>
                        <div className='market-scanner__pulse' />
                        <strong>{isScanning ? 'Collecting live market samples' : 'Scanner is ready'}</strong>
                        <p>{isScanning ? 'A market needs at least 20 valid ticks before its statistics appear.' : 'Start scanning to load available Deriv synthetic markets and calculate their live statistics.'}</p>
                    </div>
                )}
                <div className='market-scanner__status' role='status'>{status}</div>
            </div>
            <footer className='market-scanner__footer'>Analysis window: up to {HISTORY_COUNT} ticks per market · Updated {updatedLabel} · No execution permissions required.</footer>
        </section>
    );
};

export default MarketScanner;
