import { useCallback, useEffect, useRef, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import { analyzeMarketWindow, MarketSetup, MarketTick, rankMarketSetups } from '@/services/market-scanner.service';
import './market-scanner.scss';

type ActiveSymbol = {
    // Current public API response fields.
    underlying_symbol?: string;
    underlying_symbol_name?: string;
    underlying_symbol_type?: string;
    // Legacy fields are retained only as a compatibility fallback.
    symbol?: string;
    display_name?: string;
    market?: string;
    submarket?: string;
};

type ScannerSymbol = ActiveSymbol & { symbol: string; display_name: string };

const MAX_MARKETS = 10;
const HISTORY_COUNT = 120;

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
                item.underlying_symbol_type,
                item.symbol,
                item.display_name,
            ].join(' ').toLowerCase();
            return Boolean(item.symbol) && /synthetic|derived|volatility|random.?index|crash|boom|step.?index|jump.?index/.test(descriptor);
        })
        .filter((item, index, all) => all.findIndex(candidate => candidate.symbol === item.symbol) === index)
        .slice(0, MAX_MARKETS);

const MarketScanner = () => {
    const [isScanning, setIsScanning] = useState(false);
    const [isStarting, setIsStarting] = useState(false);
    const [setups, setSetups] = useState<MarketSetup[]>([]);
    const [status, setStatus] = useState('Ready to scan Deriv synthetic markets.');
    const [error, setError] = useState('');
    const [lastUpdated, setLastUpdated] = useState<number | null>(null);
    const subscriptionIds = useRef<string[]>([]);
    const messageSubscription = useRef<{ unsubscribe?: () => void } | null>(null);
    const tickWindows = useRef<Map<string, MarketTick[]>>(new Map());
    const session = useRef(0);
    const running = useRef(false);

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
        releaseScannerSubscriptions();
        setSetups([]);
        setError('');
        setStatus('Loading available synthetic markets…');

        try {
            const symbolsResponse = await doUntilDone(() => api.send({ active_symbols: 'brief' }), [], api_base);
            if (currentSession !== session.current) return;
            if (symbolsResponse?.error) {
                throw new Error(symbolsResponse.error.message || 'Unable to load active markets.');
            }

            const symbols = getScannerSymbols((symbolsResponse?.active_symbols || []) as ActiveSymbol[]);
            if (symbols.length === 0) {
                throw new Error('Deriv returned no eligible synthetic markets. Check the connection and try again.');
            }

            // Create each window before subscribing so the first streamed ticks are not discarded.
            symbols.forEach(item => tickWindows.current.set(String(item.symbol), []));
            const updateRankings = () => {
                const currentSetups = symbols
                    .map(item => analyzeMarketWindow(
                        String(item.symbol),
                        item.display_name || String(item.symbol),
                        tickWindows.current.get(String(item.symbol)) || []
                    ))
                    .filter((item): item is MarketSetup => item !== null);
                setSetups(rankMarketSetups(currentSetups));
                setLastUpdated(Date.now());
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

                const next = [...current, { epoch, quote }].slice(-HISTORY_COUNT);
                tickWindows.current.set(symbol, next);
                updateRankings();
            });

            setStatus(`Connecting to ${symbols.length} synthetic markets…`);
            let successfulSubscriptions = 0;

            for (const item of symbols) {
                if (currentSession !== session.current) break;
                const symbol = String(item.symbol);
                try {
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
                        break;
                    }
                    if (response?.error) {
                        console.warn(`Market scanner could not load ${symbol}:`, response.error.message);
                        continue;
                    }

                    const history = response?.history;
                    const prices = Array.isArray(history?.prices) ? history.prices : [];
                    const times = Array.isArray(history?.times) ? history.times : [];
                    const historicalTicks = prices.map((quote: number, index: number) => ({
                        quote: Number(quote),
                        epoch: Number(times[index]),
                    })).filter((tick: MarketTick) => Number.isFinite(tick.quote) && Number.isFinite(tick.epoch));

                    // Preserve any live ticks received while the history request was in flight.
                    const liveTicks = tickWindows.current.get(symbol) || [];
                    const merged = new Map<number, MarketTick>();
                    [...historicalTicks, ...liveTicks].forEach(tick => merged.set(tick.epoch, tick));
                    tickWindows.current.set(symbol, [...merged.values()].sort((a, b) => a.epoch - b.epoch).slice(-HISTORY_COUNT));

                    const subscriptionId = response?.subscription?.id;
                    if (subscriptionId) {
                        subscriptionIds.current.push(String(subscriptionId));
                        successfulSubscriptions += 1;
                    }
                } catch (marketError) {
                    console.warn(`Market scanner could not subscribe to ${symbol}:`, marketError);
                }
            }

            if (currentSession !== session.current) return;
            updateRankings();
            if (successfulSubscriptions === 0) {
                throw new Error('No market tick subscriptions were accepted. Check your Deriv connection and try again.');
            }

            setStatus(`Scanning ${successfulSubscriptions} of ${symbols.length} synthetic markets in read-only mode.`);
            if (setups.length === 0) {
                setStatus(`Connected to ${successfulSubscriptions} markets. Waiting for live ticks to calculate conditions.`);
            }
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
    }, [releaseScannerSubscriptions, setups.length]);

    useEffect(() => () => {
        session.current += 1;
        running.current = false;
        releaseScannerSubscriptions();
    }, [releaseScannerSubscriptions]);

    const rankedSetups = rankMarketSetups(setups);
    const updatedLabel = lastUpdated ? new Date(lastUpdated).toLocaleTimeString() : '—';

    return (
        <section className='market-scanner'>
            <header className='market-scanner__header'>
                <div className='market-scanner__intro'>
                    <p className='market-scanner__eyebrow'>TRADE ASSASSIN INTELLIGENCE</p>
                    <h2>AI Market Scanner 1.0</h2>
                    <p className='market-scanner__subtitle'>Live synthetic-market monitoring, statistical context and ranked market conditions.</p>
                </div>
                <div className='market-scanner__actions'>
                    {!isScanning ? (
                        <button className='market-scanner__button market-scanner__button--primary' onClick={startScan} type='button' disabled={isStarting}>
                            {isStarting ? 'Starting scanner…' : 'Start scanning'}
                        </button>
                    ) : (
                        <button className='market-scanner__button market-scanner__button--stop' onClick={stopScan} type='button'>
                            {isStarting ? 'Cancel startup' : 'Pause scanner'}
                        </button>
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
                <div><span>Scanner status</span><strong className={isScanning ? 'is-live' : ''}>{isStarting ? 'STARTING' : isScanning ? 'LIVE' : 'PAUSED'}</strong></div>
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
                        <p>{isScanning ? 'A market needs at least 20 valid ticks before its statistics appear.' : 'Tap Start scanning to load available Deriv synthetic markets and calculate their live statistics.'}</p>
                    </div>
                )}
                <div className='market-scanner__status' role='status'>{status}</div>
            </div>
            <footer className='market-scanner__footer'>Analysis window: up to {HISTORY_COUNT} ticks per market · Updated {updatedLabel} · No execution permissions required.</footer>
        </section>
    );
};

export default MarketScanner;
