import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import { derivPipSizeToDecimals } from '@/utils/deriv-price-precision';
import './trade-assassin-digit-intelligence.scss';

const MARKETS = ['1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V', 'R_10', 'R_25', 'R_50', 'R_75', 'R_100'];
const SAMPLE_LIMIT = 5000;
type Tick = { quote: number; epoch: number; digit: number };
type MarketStats = { symbol: string; ticks: Tick[]; lastTickAt: number };

const getLastDigit = (quote: number, pipSize: number) => {
    const decimals = derivPipSizeToDecimals(pipSize);
    const fixed = quote.toFixed(Math.max(0, Math.min(10, decimals)));
    return Number(fixed.replace(/\D/g, '').slice(-1));
};

const TradeAssassinDigitIntelligence = () => {
    const { connectionStatus } = useApiBase();
    const [market, setMarket] = useState(MARKETS[0]);
    const [predictionDigit, setPredictionDigit] = useState('5');
    const [overBarrier, setOverBarrier] = useState('4');
    const [stats, setStats] = useState<Record<string, MarketStats>>({});
    const [status, setStatus] = useState('Connect your Deriv account to start live digit analysis.');
    const [connected, setConnected] = useState(false);
    const subscriptionIds = useRef<string[]>([]);
    const ticksRef = useRef<Record<string, Tick[]>>({});

    useEffect(() => {
        if (connectionStatus !== CONNECTION_STATUS.OPENED || !api_base.api) {
            ticksRef.current = {};
            setStats({});
            setConnected(false);
            setStatus('Waiting for the shared Deriv connection. No simulated data is used.');
            return;
        }
        const api = api_base.api;
        const stream = api.onMessage?.();
        if (!stream?.subscribe) {
            setStatus('Deriv message stream is unavailable. Reconnect and retry.');
            return;
        }
        let active = true;
        const pipSizes: Record<string, number> = {};
        const messageSub = stream.subscribe(({ data }: { data: any }) => {
            if (!active || data?.msg_type !== 'tick' || !data.tick?.symbol) return;
            const symbol = String(data.tick.symbol);
            if (!MARKETS.includes(symbol)) return;
            const quote = Number(data.tick.quote);
            const epoch = Number(data.tick.epoch);
            if (!Number.isFinite(quote) || !Number.isFinite(epoch)) return;
            const rawPipSize = data.tick.pip_size ?? pipSizes[symbol];
            const pipSize = Number(rawPipSize);
            if (!Number.isFinite(pipSize) || pipSize <= 0) {
                setStatus(`Live tick received for ${symbol}, but Deriv did not provide valid pip-size metadata. Its digit statistics are withheld.`);
                return;
            }
            const next = ticksRef.current[symbol] || [];
            next.push({ quote, epoch, digit: getLastDigit(quote, pipSize) });
            if (next.length > SAMPLE_LIMIT) next.splice(0, next.length - SAMPLE_LIMIT);
            ticksRef.current[symbol] = next;
            setStats(current => ({ ...current, [symbol]: { symbol, ticks: [...next], lastTickAt: Date.now() } }));
        });
        setConnected(true);
        setStatus('Subscribing to live ticks for the 13 supported Volatility markets…');
        void (async () => {
            try {
                const activeSymbols = await doUntilDone(() => api.send({ active_symbols: 'brief' }), [], api_base);
                (activeSymbols?.active_symbols || []).forEach((item: any) => {
                    const symbol = String(item.underlying_symbol || item.symbol || '');
                    const pipSize = Number(item.pip_size);
                    if (MARKETS.includes(symbol) && Number.isFinite(pipSize)) pipSizes[symbol] = pipSize;
                });
                const missingPrecision = MARKETS.filter(symbol => !Number.isFinite(pipSizes[symbol]) || pipSizes[symbol] <= 0);
                if (missingPrecision.length) {
                    throw new Error('Missing valid Deriv pip-size metadata for: ' + missingPrecision.join(', '));
                }
                await Promise.all(MARKETS.map(async symbol => {
                    try {
                        const response = await api.send({ ticks: symbol, subscribe: 1 });
                        if (response?.error) throw new Error(response.error.message || 'Tick subscription rejected.');
                        const id = response?.subscription?.id;
                        if (id && active) subscriptionIds.current.push(String(id));
                        else if (id) void api.forget(String(id));
                    } catch (error) {
                        console.warn('Digit Intelligence subscription failed for', symbol, error);
                    }
                }));
                if (active) setStatus('Live subscriptions requested for all 13 markets. Per-market statistics appear only after a real tick is received with verified pip-size metadata.');
            } catch (error) {
                if (active) setStatus('Unable to discover market precision or subscribe to live ticks. Reconnect and retry.');
                console.warn('Digit Intelligence market discovery failed:', error);
            }
        })();
        return () => {
            active = false;
            setConnected(false);
            messageSub.unsubscribe?.();
            const ids = [...subscriptionIds.current];
            subscriptionIds.current = [];
            ids.forEach(id => { try { void api.forget(id); } catch (error) { console.warn('Digit Intelligence unsubscribe failed', error); } });
        };
    }, [connectionStatus]);

    const current = stats[market];
    const ticks = current?.ticks || [];
    const counts = useMemo(() => Array.from({ length: 10 }, (_, digit) => ticks.filter(tick => tick.digit === digit).length), [ticks]);
    const total = ticks.length;
    const even = counts.reduce((sum, count, digit) => sum + (digit % 2 === 0 ? count : 0), 0);
    const odd = total - even;
    const barrier = Math.max(0, Math.min(8, Number(overBarrier)));
    const overCount = counts.slice(barrier + 1).reduce((sum, count) => sum + count, 0);
    const underCount = total - overCount;
    const matchesCount = counts[Number(predictionDigit)] || 0;
    const differsCount = total - matchesCount;
    const rises = ticks.slice(1).filter((tick, index) => tick.quote > ticks[index].quote).length;
    const falls = ticks.slice(1).filter((tick, index) => tick.quote < ticks[index].quote).length;
    const unchanged = Math.max(0, total - 1 - rises - falls);
    const last = ticks[ticks.length - 1];
    const transitions = useMemo(() => {
        const matrix = Array.from({ length: 10 }, () => Array(10).fill(0));
        ticks.slice(1).forEach((tick, index) => { matrix[ticks[index].digit][tick.digit] += 1; });
        return matrix;
    }, [ticks]);
    const transitionTotal = transitions.flat().reduce((sum, value) => sum + value, 0);
    const entropy = counts.reduce((sum, count) => {
        if (!count || !total) return sum;
        const p = count / total;
        return sum - p * Math.log2(p);
    }, 0);
    const percent = (value: number) => total ? (100 * value / total).toFixed(1) + '%' : '—';
    const transitionPercent = (value: number) => total > 1 ? (100 * value / (total - 1)).toFixed(1) + '%' : '—';

    return <main className='ta-digit'>
        <header className='ta-digit__header'>
            <div><p className='ta-digit__eyebrow'>MRTRADEASSASSIN · MARKET INTELLIGENCE</p><h1>Trade Assassin Digit Intelligence</h1><p>Live statistical analysis of Deriv synthetic indices. Read-only: this module never places trades.</p></div>
            <span className={connected ? 'ta-digit__live ta-digit__live--on' : 'ta-digit__live'}>{connected ? 'DERIV CONNECTED' : 'DISCONNECTED'}</span>
        </header>
        <div className='ta-digit__toolbar'>
            <label htmlFor='ta-digit-market'>Market</label>
            <select id='ta-digit-market' value={market} onChange={event => setMarket(event.target.value)}>{MARKETS.map(symbol => <option key={symbol} value={symbol}>{symbol}</option>)}</select>
            <span>{total.toLocaleString()} / {SAMPLE_LIMIT.toLocaleString()} ticks collected</span>
        </div>
        <p className='ta-digit__status' role='status'>{status}</p>
        <section className='ta-digit__metrics'>
            <article><span>Last digit</span><strong>{last ? last.digit : '—'}</strong><small>{last ? new Date(last.epoch * 1000).toLocaleTimeString() : 'Awaiting ticks'}</small></article>
            <article><span>Even</span><strong>{percent(even)}</strong><small>{even.toLocaleString()} observations</small></article>
            <article><span>Odd</span><strong>{percent(odd)}</strong><small>{odd.toLocaleString()} observations</small></article>
            <article><span>Shannon entropy</span><strong>{total ? entropy.toFixed(3) : '—'}</strong><small>Maximum 3.322 bits</small></article>
        </section>
        <section className='ta-digit__panel'>
            <div className='ta-digit__panel-title'><div><h2>Last-digit distribution</h2><p>Observed frequency, not a forecast of the next tick.</p></div><span>{total.toLocaleString()} samples</span></div><div className='ta-digit__filters'><label>Over/Under barrier <select value={overBarrier} onChange={event => setOverBarrier(event.target.value)}>{Array.from({length:9},(_,i)=><option key={i} value={i}>{i}</option>)}</select></label><label>Matches/Differs digit <select value={predictionDigit} onChange={event => setPredictionDigit(event.target.value)}>{Array.from({length:10},(_,i)=><option key={i} value={i}>{i}</option>)}</select></label></div>
            <div className='ta-digit__bars'>{counts.map((count, digit) => <div className='ta-digit__bar' key={digit}><div className='ta-digit__bar-track'><i style={{ height: total ? (count / total * 100) + '%' : '0%' }} /></div><strong>{percent(count)}</strong><span>{digit}</span></div>)}</div>
        </section>
        <section className='ta-digit__grid'>
            <article className='ta-digit__panel'><h2>Contract-family observations</h2><div className='ta-digit__stat-row'><span>Even / Odd</span><strong>{percent(even)} / {percent(odd)}</strong></div><div className='ta-digit__stat-row'><span>Over {barrier} / Under {barrier + 1}</span><strong>{percent(overCount)} / {percent(underCount)}</strong></div><div className='ta-digit__stat-row'><span>Matches {predictionDigit} / Differs</span><strong>{percent(matchesCount)} / {percent(differsCount)}</strong></div><div className='ta-digit__stat-row'><span>Rise / Fall / unchanged</span><strong>{ticks.length > 1 ? transitionPercent(rises) + ' / ' + transitionPercent(falls) + ' / ' + transitionPercent(unchanged) : 'Awaiting samples'}</strong></div></article>
            <article className='ta-digit__panel'><h2>Transition matrix</h2><p>Counts of observed digit-to-digit transitions in this sample.</p><div className='ta-digit__matrix'>{transitions.map((row, from) => row.map((value, to) => <span key={from + '-' + to} title={from + ' to ' + to}>{value}</span>))}</div><small>{transitionTotal.toLocaleString()} transitions · No predictive edge inferred from frequency alone.</small></article>
        </section>
        <footer className='ta-digit__disclaimer'>Statistical observations only. Historical frequency does not establish future probability or profitability. No signal is approved and no trade can be executed from this module.</footer>
    </main>;
};

export default TradeAssassinDigitIntelligence;
