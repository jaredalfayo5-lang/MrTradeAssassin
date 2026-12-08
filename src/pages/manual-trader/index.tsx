import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { doUntilDone } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import { useStore } from '@/hooks/useStore';
import {
    CONNECTION_STATUS,
    authData$,
    connectionStatus$,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import Chart from '../chart/chart';
import './manual-trader.scss';

type TradeKind = 'OVER_UNDER' | 'MATCH_DIFF' | 'EVEN_ODD';
type TradeMode = 'CLASSIC' | 'DIGITS';
type ClassicKind = 'RISE_FALL' | 'HIGHER_LOWER' | 'TOUCH_NO_TOUCH' | 'STAYS_IN_GOES_OUT' | 'ENDS_IN_OUT';
type Quote = { id: string; ask_price: number; payout: number; profit?: number };
type Position = {
    id: string;
    symbol: string;
    contract: string;
    stake: number;
    payout: number;
    status: string;
    canSell?: boolean;
    profit?: number;
    buyTime: string;
};
type HistoryTrade = {
    id: string;
    symbol: string;
    contract: string;
    stake: number;
    payout: number;
    profit: number;
    buyTime: string;
};
type Tick = { quote: number; epoch: number };

const MARKETS = [
    { value: '1HZ100V', label: 'Volatility 100 (1s) Index' },
    { value: '1HZ75V', label: 'Volatility 75 (1s) Index' },
    { value: '1HZ50V', label: 'Volatility 50 (1s) Index' },
    { value: '1HZ25V', label: 'Volatility 25 (1s) Index' },
    { value: '1HZ10V', label: 'Volatility 10 (1s) Index' },
    { value: 'R_100', label: 'Volatility 100 Index' },
    { value: 'R_75', label: 'Volatility 75 Index' },
    { value: 'R_50', label: 'Volatility 50 Index' },
    { value: 'R_25', label: 'Volatility 25 Index' },
    { value: 'R_10', label: 'Volatility 10 Index' },
];

const getPrecision = (symbol: string, quote?: number) => {
    const pip = Number((api_base as any).pip_sizes?.[symbol]);
    if (Number.isFinite(pip) && pip > 0) return Math.max(0, Math.min(8, Math.round(-Math.log10(pip))));
    if (typeof quote === 'number') {
        const decimals = String(quote).split('.')[1]?.length ?? 2;
        return Math.max(0, Math.min(8, decimals));
    }
    return 2;
};

const getLastDigit = (quote: number, precision: number) => {
    const fixed = quote.toFixed(precision);
    const digits = fixed.replace(/\D/g, '');
    return Number(digits.slice(-1));
};

const formatMoney = (value?: number, currency = 'USD') =>
    typeof value === 'number' && Number.isFinite(value)
        ? new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: 2 }).format(value)
        : '—';

const ManualTrader = () => {
    const { chart_store } = useStore();
    const [symbol, setSymbol] = useState(chart_store.symbol || '1HZ100V');
    const [tradeMode, setTradeMode] = useState<TradeMode>('CLASSIC');
    const [classicKind, setClassicKind] = useState<ClassicKind>('RISE_FALL');
    const [classicBarrier, setClassicBarrier] = useState('+0.1');
    const [classicBarrier2, setClassicBarrier2] = useState('-0.1');
    const [durationUnit, setDurationUnit] = useState<'t' | 's' | 'm'>('t');
    const [ticks, setTicks] = useState<Tick[]>([]);
    const [kind, setKind] = useState<TradeKind>('OVER_UNDER');
    const [barrier, setBarrier] = useState(5);
    const [duration, setDuration] = useState(5);
    const [stakeInput, setStakeInput] = useState('10');
    const [quotes, setQuotes] = useState<{ primary: Quote | null; opposite: Quote | null }>({ primary: null, opposite: null });
    const [quoteLoading, setQuoteLoading] = useState(false);
    const [tradeLoading, setTradeLoading] = useState(false);
    const [positions, setPositions] = useState<Position[]>([]);
    const [history, setHistory] = useState<HistoryTrade[]>([]);
    const historyRefreshIds = useRef<Set<string>>(new Set());
    const [message, setMessage] = useState('Connect your Deriv account to begin.');
    const [feedStatus, setFeedStatus] = useState('CONNECTING');
    const [connectionRevision, setConnectionRevision] = useState(0);
    const [account, setAccount] = useState<any>(authData$.getValue());
    const tickSubscriptionId = useRef<string | null>(null);
    const latestTicks = useRef<Tick[]>([]);
    const apiRef = useRef<any>(null);

    useEffect(() => {
        if (chart_store.symbol && chart_store.symbol !== symbol) setSymbol(chart_store.symbol);
    }, [chart_store.symbol]);

    const stake = Number(stakeInput);
    const currency = account?.currency || 'USD';
    const isDemo = account?.is_virtual === 1 || account?.is_virtual === true || account?.account_type === 'demo' || /^VRT/.test(account?.loginid || '');
    const isAuthorized = Boolean(account?.loginid);
    const latestTick = ticks[ticks.length - 1];
    const precision = getPrecision(symbol, latestTick?.quote);
    const price = latestTick ? latestTick.quote.toFixed(precision) : '—';
    const digitCounts = useMemo(() => {
        const counts = Array(10).fill(0);
        ticks.forEach(tick => counts[getLastDigit(tick.quote, getPrecision(symbol, tick.quote))]++);
        return counts;
    }, [ticks, symbol]);
    const digitPercentages = useMemo(
        () => digitCounts.map(count => (ticks.length ? (count / ticks.length) * 100 : 0)),
        [digitCounts, ticks.length]
    );
    const lastDigit = latestTick ? getLastDigit(latestTick.quote, precision) : null;
    const chartPoints = useMemo(() => {
        if (ticks.length < 2) return '';
        const values = ticks.slice(-80).map(tick => tick.quote);
        const min = Math.min(...values);
        const max = Math.max(...values);
        const range = max - min || 1;
        return values.map((value, index) => {
            const x = (index / Math.max(values.length - 1, 1)) * 1000;
            const y = 180 - ((value - min) / range) * 150 - 15;
            return `${x},${y}`;
        }).join(' ');
    }, [ticks]);

    useEffect(() => {
        const authSub = authData$.subscribe(value => setAccount(value));
        const statusSub = connectionStatus$.subscribe(status => {
            if (status === CONNECTION_STATUS.OPENED) { setFeedStatus('LIVE'); setConnectionRevision(value => value + 1); }
            else if (status === CONNECTION_STATUS.CLOSED) setFeedStatus('DISCONNECTED');
            else setFeedStatus('CONNECTING');
        });
        return () => {
            authSub.unsubscribe();
            statusSub.unsubscribe();
        };
    }, []);

    useEffect(() => {
        let disposed = false;
        let subscription: any;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const connect = async () => {
            const api: any = api_base.api;
            apiRef.current = api;
            if (!api || api.connection?.readyState !== 1) {
                setTicks([]);
                setFeedStatus('WAITING FOR CONNECTION');
                return;
            }
            setFeedStatus('LOADING MARKET');
            subscription = api.onMessage().subscribe(({ data }: any) => {
                if (data?.msg_type !== 'tick' || data.tick?.symbol !== symbol) return;
                const tick = { quote: Number(data.tick.quote), epoch: Number(data.tick.epoch) };
                if (!Number.isFinite(tick.quote)) return;
                latestTicks.current = [...latestTicks.current.slice(-199), tick];
                setTicks(latestTicks.current);
            });
            try {
                const response = await doUntilDone(() => api.send({
                    ticks_history: symbol,
                    count: 100,
                    end: 'latest',
                    style: 'ticks',
                    subscribe: 1,
                }), [], api_base);
                if (disposed) return;
                if (response?.error) throw new Error(response.error.message || 'Market data request failed');
                const history = response?.history;
                const prices: number[] = history?.prices || [];
                const times: number[] = history?.times || [];
                const initial = prices.map((quote, index) => ({ quote: Number(quote), epoch: Number(times[index] || 0) }))
                    .filter(tick => Number.isFinite(tick.quote));
                latestTicks.current = initial.slice(-200);
                setTicks(latestTicks.current);
                tickSubscriptionId.current = response?.subscription?.id || null;
                setFeedStatus('LIVE');
                setMessage('Live market feed connected.');
            } catch (error: any) {
                if (!disposed) {
                    setFeedStatus('FEED ERROR');
                    setMessage(error?.message || 'Unable to load market ticks.');
                }
            }
        };
        timeout = setTimeout(connect, 100);
        return () => {
            disposed = true;
            if (timeout) clearTimeout(timeout);
            subscription?.unsubscribe?.();
            const api: any = api_base.api;
            if (tickSubscriptionId.current && api?.connection?.readyState === 1) {
                api.send({ forget: tickSubscriptionId.current });
            }
            tickSubscriptionId.current = null;
            latestTicks.current = [];
        };
    }, [symbol, connectionRevision]);

    useEffect(() => {
        let cancelled = false;
        const api: any = api_base.api;
        if (!isAuthorized || !api || api.connection?.readyState !== 1 || !Number.isFinite(stake) || stake <= 0) {
            setQuotes({ primary: null, opposite: null });
            return;
        }
        setQuoteLoading(true);
        const timer = setTimeout(async () => {
            const contracts = tradeMode === 'CLASSIC'
                ? classicKind === 'RISE_FALL' ? ['CALL', 'PUT'] : classicKind === 'HIGHER_LOWER' ? ['HIGHER', 'LOWER'] : classicKind === 'TOUCH_NO_TOUCH' ? ['ONETOUCH', 'NOTOUCH'] : classicKind === 'STAYS_IN_GOES_OUT' ? ['RANGE', 'UPORDOWN'] : ['EXPIRYRANGE', 'EXPIRYMISS']
                : kind === 'OVER_UNDER'
                    ? ['DIGITOVER', 'DIGITUNDER']
                    : kind === 'MATCH_DIFF'
                        ? ['DIGITMATCH', 'DIGITDIFF']
                        : ['DIGITEVEN', 'DIGITODD'];
            const makeRequest = (contract_type: string) => ({
                proposal: 1,
                amount: stake,
                basis: 'stake',
                contract_type,
                currency,
                duration,
                duration_unit: tradeMode === 'CLASSIC' ? durationUnit : 't',
                underlying_symbol: symbol,
                ...(tradeMode === 'DIGITS' && kind !== 'EVEN_ODD' ? { barrier: String(barrier) } : {}),
                ...(tradeMode === 'CLASSIC' && classicKind !== 'RISE_FALL' ? { barrier: classicBarrier } : {}),
                ...(tradeMode === 'CLASSIC' && (classicKind === 'STAYS_IN_GOES_OUT' || classicKind === 'ENDS_IN_OUT') ? { barrier2: classicBarrier2 } : {}),
            });
            try {
                const [first, second] = await Promise.all(contracts.map(contract => doUntilDone(() => api.send(makeRequest(contract)), [], api_base)));
                if (cancelled) return;
                if (first?.error || second?.error) {
                    throw new Error(first?.error?.message || second?.error?.message || 'Quote unavailable');
                }
                setQuotes({
                    primary: first?.proposal || null,
                    opposite: second?.proposal || null,
                });
                setMessage('Live quotes received from Deriv.');
            } catch (error: any) {
                if (!cancelled) {
                    setQuotes({ primary: null, opposite: null });
                    setMessage(error?.message || 'Unable to retrieve trade quotes.');
                }
            } finally {
                if (!cancelled) setQuoteLoading(false);
            }
        }, 300);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [symbol, tradeMode, classicKind, classicBarrier, classicBarrier2, durationUnit, kind, barrier, duration, stake, currency, isAuthorized, connectionRevision, feedStatus]);

    const loadHistory = useCallback(async () => {
        const api: any = api_base.api;
        if (!isAuthorized || !api || api.connection?.readyState !== 1) return;
        try {
            const response = await doUntilDone(() => api.send({
                profit_table: 1,
                limit: 25,
                sort: 'DESC',
                description: 1,
            }), [], api_base);
            if (response?.error) throw new Error(response.error.message || 'Unable to load trade history.');
            const transactions = response?.profit_table?.transactions || [];
            setHistory(transactions.map((transaction: any, index: number) => {
                const buyPrice = Number(transaction.buy_price || 0);
                const sellPrice = Number(transaction.sell_price || transaction.payout || 0);
                const purchaseTime = Number(transaction.purchase_time || 0);
                return {
                    id: String(transaction.transaction_id || transaction.contract_id || `history-${purchaseTime}-${index}`),
                    symbol: String(transaction.underlying_symbol || transaction.symbol || transaction.shortcode || '—'),
                    contract: String(transaction.contract_type || transaction.shortcode || 'Closed contract'),
                    stake: buyPrice,
                    payout: Number(transaction.payout || sellPrice),
                    profit: Number(transaction.profit ?? (sellPrice - buyPrice)),
                    buyTime: purchaseTime ? new Date(purchaseTime * 1000).toLocaleString() : '—',
                };
            }));
        } catch (error: any) {
            setMessage(error?.message || 'Unable to load recent trade history.');
        }
    }, [isAuthorized, connectionRevision]);

    useEffect(() => {
        const api: any = api_base.api;
        if (!api || api.connection?.readyState !== 1) return;
        const subscription = api.onMessage().subscribe(({ data }: any) => {
            if (data?.msg_type !== 'proposal_open_contract' || !data.proposal_open_contract) return;
            const contract = data.proposal_open_contract;
            const id = String(contract.contract_id || '');
            if (!id) return;
            setPositions(previous => previous.map(position => position.id === id ? {
                ...position,
                status: contract.is_sold || contract.is_expired ? 'CLOSED' : 'OPEN',
                canSell: Boolean(contract.is_valid_to_sell) && !contract.is_sold && !contract.is_expired,
                profit: Number(contract.profit ?? position.profit ?? 0),
            } : position));
            if ((contract.is_sold || contract.is_expired) && !historyRefreshIds.current.has(id)) {
                historyRefreshIds.current.add(id);
                void loadHistory();
            }
        });
        return () => subscription?.unsubscribe?.();
    }, [feedStatus, loadHistory]);

    useEffect(() => {
        if (!isAuthorized) {
            setHistory([]);
            historyRefreshIds.current.clear();
            return;
        }
        void loadHistory();
    }, [isAuthorized, connectionRevision, account?.loginid, loadHistory]);

    // Restore the account's open contracts when Manual Trader is opened or the account reconnects.
    useEffect(() => {
        let cancelled = false;
        const api: any = api_base.api;
        if (!isAuthorized) {
            setPositions([]);
            return;
        }
        if (!api || api.connection?.readyState !== 1) return;
        const restorePortfolio = async () => {
            try {
                const response = await doUntilDone(() => api.send({ portfolio: 1 }), [], api_base);
                if (response?.error) throw new Error(response.error.message || 'Unable to load account portfolio.');
                const contracts = response?.portfolio?.contracts || [];
                if (cancelled) return;
                const restored = contracts.map((contract: any) => ({
                    id: String(contract.contract_id),
                    symbol: String(contract.underlying_symbol || '—'),
                    contract: String(contract.contract_type || 'Contract'),
                    stake: Number(contract.buy_price || 0),
                    payout: Number(contract.payout || 0),
                    status: 'OPEN',
                    profit: Number(contract.profit || 0),
                    buyTime: contract.purchase_time
                        ? new Date(Number(contract.purchase_time) * 1000).toLocaleTimeString()
                        : '—',
                }));
                setPositions(previous => {
                    const restoredIds = new Set(restored.map((position: Position) => position.id));
                    const recentLocal = previous.filter(position => !restoredIds.has(position.id));
                    return [...recentLocal, ...restored].slice(0, 20);
                });
                await Promise.all(contracts.slice(0, 20).map((contract: any) =>
                    doUntilDone(() => api.send({
                        proposal_open_contract: 1,
                        contract_id: Number(contract.contract_id),
                        subscribe: 1,
                    }), [], api_base).catch(() => undefined)
                ));
            } catch (error: any) {
                if (!cancelled) setMessage(error?.message || 'Unable to restore open account contracts.');
            }
        };
        restorePortfolio();
        return () => { cancelled = true; };
    }, [isAuthorized, connectionRevision, account?.loginid]);

    const buy = useCallback(async (side: 'primary' | 'opposite') => {
        const quote = quotes[side];
        const api: any = api_base.api;
        if (!quote?.id || !api || api.connection?.readyState !== 1) {
            setMessage('A current valid quote is required before purchasing.');
            return;
        }
        if (!isAuthorized) {
            setMessage('Please log in to Deriv before placing a trade.');
            return;
        }
        if (!isDemo) {
            setMessage('Real-account purchases are locked until demo testing is completed and live trading is explicitly enabled.');
            return;
        }
        if (tradeLoading) return;
        setTradeLoading(true);
        setMessage('Submitting demo purchase…');
        try {
            const response = await doUntilDone(() => api.send({ buy: quote.id, price: quote.ask_price }), [], api_base);
            if (response?.error || !response?.buy?.contract_id) {
                throw new Error(response?.error?.message || 'Deriv did not confirm the purchase.');
            }
            const contractId = String(response.buy.contract_id);
            const contract = tradeMode === 'CLASSIC'
                ? (classicKind === 'RISE_FALL' ? (side === 'primary' ? 'Rise' : 'Fall') : classicKind === 'HIGHER_LOWER' ? (side === 'primary' ? 'Higher' : 'Lower') : classicKind === 'TOUCH_NO_TOUCH' ? (side === 'primary' ? 'Touch' : 'No Touch') : classicKind === 'STAYS_IN_GOES_OUT' ? (side === 'primary' ? 'Stays In' : 'Goes Out') : (side === 'primary' ? 'Ends In' : 'Ends Out'))
                : kind === 'OVER_UNDER'
                    ? (side === 'primary' ? 'Over' : 'Under')
                    : kind === 'MATCH_DIFF'
                        ? (side === 'primary' ? 'Matches' : 'Differs')
                        : (side === 'primary' ? 'Even' : 'Odd');
            setPositions(previous => [{
                id: contractId,
                symbol,
                contract,
                stake,
                payout: quote.payout,
                status: 'OPEN',
                profit: 0,
                buyTime: new Date().toLocaleTimeString(),
            }, ...previous].slice(0, 20));
            await doUntilDone(() => api.send({ proposal_open_contract: 1, contract_id: Number(contractId), subscribe: 1 }), [], api_base);
            setMessage(`Demo contract ${contractId} purchased successfully.`);
        } catch (error: any) {
            setMessage(error?.message || 'Purchase failed.');
        } finally {
            setTradeLoading(false);
        }
    }, [quotes, isAuthorized, isDemo, tradeLoading, tradeMode, classicKind, kind, symbol, stake]);

    const sell = async (contractId: string) => {
        const api: any = api_base.api;
        if (!isDemo) {
            setMessage('Real-account selling is locked in this integration stage.');
            return;
        }
        const position = positions.find(item => item.id === contractId);
        if (!position?.canSell) {
            setMessage('This contract is not currently valid to sell.');
            return;
        }
        if (!api || api.connection?.readyState !== 1) return;
        try {
            const result = await doUntilDone(() => api.send({ sell: Number(contractId), price: 0 }), [], api_base);
            if (result?.error) throw new Error(result.error.message);
            setMessage(`Close request submitted for contract ${contractId}.`);
        } catch (error: any) {
            setMessage(error?.message || 'Unable to close this contract.');
        }
    };

    const primaryName = tradeMode === 'CLASSIC' ? (classicKind === 'RISE_FALL' ? 'Rise' : classicKind === 'HIGHER_LOWER' ? 'Higher' : classicKind === 'TOUCH_NO_TOUCH' ? 'Touch' : classicKind === 'STAYS_IN_GOES_OUT' ? 'Stays In' : 'Ends In') : kind === 'OVER_UNDER' ? 'Over' : kind === 'MATCH_DIFF' ? 'Matches' : 'Even';
    const oppositeName = tradeMode === 'CLASSIC' ? (classicKind === 'RISE_FALL' ? 'Fall' : classicKind === 'HIGHER_LOWER' ? 'Lower' : classicKind === 'TOUCH_NO_TOUCH' ? 'No Touch' : classicKind === 'STAYS_IN_GOES_OUT' ? 'Goes Out' : 'Ends Out') : kind === 'OVER_UNDER' ? 'Under' : kind === 'MATCH_DIFF' ? 'Differs' : 'Odd';
    const primaryContract = tradeMode === 'CLASSIC' ? (classicKind === 'RISE_FALL' ? 'CALL' : classicKind === 'HIGHER_LOWER' ? 'HIGHER' : classicKind === 'TOUCH_NO_TOUCH' ? 'ONETOUCH' : classicKind === 'STAYS_IN_GOES_OUT' ? 'RANGE' : 'EXPIRYRANGE') : kind === 'OVER_UNDER' ? 'DIGITOVER' : kind === 'MATCH_DIFF' ? 'DIGITMATCH' : 'DIGITEVEN';
    const oppositeContract = tradeMode === 'CLASSIC' ? (classicKind === 'RISE_FALL' ? 'PUT' : classicKind === 'HIGHER_LOWER' ? 'LOWER' : classicKind === 'TOUCH_NO_TOUCH' ? 'NOTOUCH' : classicKind === 'STAYS_IN_GOES_OUT' ? 'UPORDOWN' : 'EXPIRYMISS') : kind === 'OVER_UNDER' ? 'DIGITUNDER' : kind === 'MATCH_DIFF' ? 'DIGITDIFF' : 'DIGITODD';
    const requiresTwoBarriers = tradeMode === 'CLASSIC' && (classicKind === 'STAYS_IN_GOES_OUT' || classicKind === 'ENDS_IN_OUT');

    return (
        <main className='ta-manual-trader'>
            <header className='ta-manual-trader__header'>
                <div>
                    <span className='ta-manual-trader__eyebrow'>TRADE ASSASSIN · MANUAL EXECUTION</span>
                    <h1>Manual Trader</h1>
                    <p>Classic Deriv manual trading with a separate digit-trading workspace.</p>
                </div>
                <div className={`ta-manual-trader__feed ta-manual-trader__feed--${feedStatus === 'LIVE' ? 'live' : 'idle'}`}>
                    <i /> {feedStatus}
                </div>
            </header>

            <section className='ta-manual-trader__market'>
                <div className='ta-manual-trader__market-icon'>▥</div>
                <div className='ta-manual-trader__market-select'>
                    <label htmlFor='ta-market-select'>Market</label>
                    <select id='ta-market-select' value={symbol} onChange={event => { const nextSymbol = event.target.value; setSymbol(nextSymbol); chart_store.onSymbolChange(nextSymbol); }}>
                        {MARKETS.map(market => <option key={market.value} value={market.value}>{market.label}</option>)}
                    </select>
                    <span>{price} <small>{latestTick ? 'LIVE PRICE' : 'WAITING FOR PRICE'}</small></span>
                </div>
                <div className='ta-manual-trader__account'>
                    <span>{isAuthorized ? account.loginid : 'ACCOUNT NOT CONNECTED'}</span>
                    <strong>{isAuthorized ? formatMoney(Number(account.balance), currency) : '—'}</strong>
                    <small>{isAuthorized ? (isDemo ? 'DEMO ACCOUNT' : 'REAL ACCOUNT · BUY LOCKED') : 'SIGN IN TO TRADE'}</small>
                </div>
            </section>

            <section className='ta-manual-trader__classic-chart' aria-label='Classic Deriv trading chart'>
                <div className='ta-manual-trader__section-heading'>
                    <div><h2>Classic DTrader chart</h2><p>Deriv SmartCharts · market selector · timeframes · chart types · drawing tools</p></div>
                    <span className='ta-manual-trader__quote-state'>LIVE CHART</span>
                </div>
                <Chart show_digits_stats={false} />
            </section>

            <section className='ta-manual-trader__chart'>
                <div className='ta-manual-trader__section-heading'>
                    <div><h2>Market chart</h2><p>Live price movement · {ticks.length} recent ticks</p></div>
                    <span className='ta-manual-trader__chart-price'>{price}</span>
                </div>
                <div className='ta-manual-trader__chart-canvas'>
                    {chartPoints ? (
                        <svg viewBox='0 0 1000 210' role='img' aria-label='Live market price chart' preserveAspectRatio='none'>
                            <defs><linearGradient id='ta-chart-fill' x1='0' x2='0' y1='0' y2='1'><stop offset='0%' stopColor='#19c4b5' stopOpacity='.28' /><stop offset='100%' stopColor='#19c4b5' stopOpacity='0' /></linearGradient></defs>
                            {[45, 90, 135, 180].map(y => <line key={y} x1='0' x2='1000' y1={y} y2={y} stroke='rgba(255,255,255,.09)' strokeDasharray='5 7' />)}
                            <polyline points={`0,210 ${chartPoints} 1000,210`} fill='url(#ta-chart-fill)' stroke='none' />
                            <polyline points={chartPoints} fill='none' stroke='#19c4b5' strokeWidth='3' strokeLinejoin='round' strokeLinecap='round' vectorEffect='non-scaling-stroke' />
                        </svg>
                    ) : <div className='ta-manual-trader__chart-wait'>Waiting for live market ticks…</div>}
                </div>
                <div className='ta-manual-trader__chart-footer'><span>LIVE FEED: {feedStatus}</span><span>SYMBOL: {symbol}</span><span>LAST DIGIT: {lastDigit ?? '—'}</span></div>
            </section>

            <section className='ta-manual-trader__digits'>
                <div className='ta-manual-trader__section-heading'>
                    <div><h2>Live digit statistics</h2><p>Last {ticks.length} ticks · frequency distribution</p></div>
                    <span>LAST DIGIT: <b>{lastDigit === null ? '—' : lastDigit}</b></span>
                </div>
                <div className='ta-manual-trader__digit-grid'>
                    {digitCounts.map((count, digit) => {
                        const percent = digitPercentages[digit];
                        const angle = Math.round(percent * 3.6);
                        return (
                            <div className={`ta-manual-trader__digit ${lastDigit === digit ? 'is-current' : ''}`} key={digit}>
                                <div className='ta-manual-trader__digit-ring' style={{ background: `conic-gradient(var(--ta-accent) ${angle}deg, #30343b ${angle}deg)` }}>
                                    <div><b>{digit}</b><span>{percent.toFixed(1)}%</span></div>
                                </div>
                                <small>{count} ticks</small>
                            </div>
                        );
                    })}
                </div>
            </section>

            <section className='ta-manual-trader__ticket'>
                <div className='ta-manual-trader__section-heading'>
                    <div><h2>Trade ticket</h2><p>Choose a contract, prediction and stake.</p></div>
                    <span className='ta-manual-trader__quote-state'>{quoteLoading ? 'UPDATING QUOTES…' : 'LIVE DERIV QUOTES'}</span>
                </div>
                <div className='ta-manual-trader__mode-switch' role='tablist' aria-label='Manual trading mode'>
                    <button type='button' role='tab' aria-selected={tradeMode === 'CLASSIC'} className={tradeMode === 'CLASSIC' ? 'is-active' : ''} onClick={() => setTradeMode('CLASSIC')}>Classic DTrader</button>
                    <button type='button' role='tab' aria-selected={tradeMode === 'DIGITS'} className={tradeMode === 'DIGITS' ? 'is-active' : ''} onClick={() => setTradeMode('DIGITS')}>Digit Trader</button>
                </div>
                {tradeMode === 'CLASSIC' && <div className='ta-manual-trader__types'>
                    {([['RISE_FALL', 'Rise / Fall'], ['HIGHER_LOWER', 'Higher / Lower'], ['TOUCH_NO_TOUCH', 'Touch / No Touch'], ['STAYS_IN_GOES_OUT', 'Stays In / Goes Out'], ['ENDS_IN_OUT', 'Ends In / Ends Out']] as [ClassicKind, string][]).map(([value, label]) => (
                        <button type='button' key={value} className={classicKind === value ? 'is-active' : ''} onClick={() => setClassicKind(value)}>{label}</button>
                    ))}
                </div>}
                {tradeMode === 'CLASSIC' && classicKind !== 'RISE_FALL' && <div className='ta-manual-trader__classic-barriers'>
                    <label className='ta-manual-trader__classic-barrier'>{requiresTwoBarriers ? 'Upper barrier' : 'Barrier'} (relative to entry price)
                        <input type='text' inputMode='decimal' value={classicBarrier} onChange={event => setClassicBarrier(event.target.value)} placeholder='+0.1' />
                    </label>
                    {requiresTwoBarriers && <label className='ta-manual-trader__classic-barrier'>Lower barrier (relative to entry price)
                        <input type='text' inputMode='decimal' value={classicBarrier2} onChange={event => setClassicBarrier2(event.target.value)} placeholder='-0.1' />
                    </label>}
                </div>}
                {tradeMode === 'DIGITS' && <div className='ta-manual-trader__types'>
                    {([
                        ['OVER_UNDER', 'Over / Under'],
                        ['MATCH_DIFF', 'Matches / Differs'],
                        ['EVEN_ODD', 'Even / Odd'],
                    ] as [TradeKind, string][]).map(([value, label]) => (
                        <button key={value} className={kind === value ? 'is-active' : ''} onClick={() => setKind(value)}>{label}</button>
                    ))}
                </div>}
                {tradeMode === 'DIGITS' && kind !== 'EVEN_ODD' && (
                    <div className='ta-manual-trader__barriers' aria-label='Digit prediction'>
                        {Array.from({ length: 10 }, (_, digit) => (
                            <button key={digit} className={barrier === digit ? 'is-active' : ''} onClick={() => setBarrier(digit)}>{digit}</button>
                        ))}
                    </div>
                )}
                <div className='ta-manual-trader__settings'>
                    <label>Duration
                        <div><input type='number' min='1' max={tradeMode === 'CLASSIC' ? (durationUnit === 'm' ? 1440 : durationUnit === 's' ? 86400 : 10) : 10} value={duration} onChange={event => setDuration(Math.max(1, Math.min(tradeMode === 'CLASSIC' ? (durationUnit === 'm' ? 1440 : durationUnit === 's' ? 86400 : 10) : 10, Number(event.target.value) || 1)))} /><span>{tradeMode === 'CLASSIC' ? (durationUnit === 't' ? 'ticks' : durationUnit === 's' ? 'seconds' : 'minutes') : 'ticks'}</span></div>
                    </label>
                    {tradeMode === 'CLASSIC' && <label>Duration unit
                        <select value={durationUnit} onChange={event => setDurationUnit(event.target.value as 't' | 's' | 'm')}>
                            <option value='t'>Ticks</option><option value='s'>Seconds</option><option value='m'>Minutes</option>
                        </select>
                    </label>}
                    <label>Stake ({currency})
                        <div><input type='number' min='0.35' step='0.01' value={stakeInput} onChange={event => setStakeInput(event.target.value)} /><span>stake</span></div>
                    </label>
                </div>
                <div className='ta-manual-trader__actions'>
                    <button className='ta-manual-trader__buy ta-manual-trader__buy--primary' disabled={!quotes.primary || quoteLoading || tradeLoading || !isAuthorized || !isDemo} onClick={() => buy('primary')}>
                        <strong>{primaryName}</strong>
                        <span>Payout <b>{formatMoney(quotes.primary?.payout, currency)}</b></span>
                        <small>{quoteLoading ? 'Getting quote…' : `${primaryContract} · Buy demo contract`}</small>
                    </button>
                    <button className='ta-manual-trader__buy ta-manual-trader__buy--opposite' disabled={!quotes.opposite || quoteLoading || tradeLoading || !isAuthorized || !isDemo} onClick={() => buy('opposite')}>
                        <strong>{oppositeName}</strong>
                        <span>Payout <b>{formatMoney(quotes.opposite?.payout, currency)}</b></span>
                        <small>{quoteLoading ? 'Getting quote…' : `${oppositeContract} · Buy demo contract`}</small>
                    </button>
                </div>
                <p className='ta-manual-trader__message' role='status'>{message}</p>
                {!isDemo && isAuthorized && <p className='ta-manual-trader__notice'>Real-account purchases are disabled. Switch to a demo account for testing.</p>}
            </section>

            <section className='ta-manual-trader__positions'>
                <div className='ta-manual-trader__section-heading'><div><h2>Portfolio</h2><p>Open contracts restored from your Deriv portfolio and this session.</p></div><span>{positions.filter(position => position.status === 'OPEN').length} OPEN</span></div>
                {positions.length ? positions.map(position => (
                    <article className='ta-manual-trader__position' key={position.id}>
                        <div><strong>{position.contract} · {position.symbol}</strong><small>#{position.id} · {position.buyTime}</small></div>
                        <div><b>{formatMoney(position.stake, currency)}</b><small>{position.status} · P/L {formatMoney(position.profit, currency)}</small></div>
                        {position.status === 'OPEN' && <button disabled={!isDemo || !position.canSell} title={!isDemo ? 'Real-account selling is locked' : !position.canSell ? 'Waiting for Deriv sell eligibility' : 'Sell contract'} onClick={() => sell(position.id)}>Sell</button>}
                    </article>
                )) : <p className='ta-manual-trader__empty'>No contracts placed in this session.</p>}
            </section>
            <section className='ta-manual-trader__history'>
                <div className='ta-manual-trader__section-heading'><div><h2>Trade history</h2><p>Recent settled contracts from your Deriv account.</p></div><span>{history.length} CLOSED</span></div>
                {history.length ? history.map(trade => (
                    <article className='ta-manual-trader__position' key={trade.id}>
                        <div><strong>{trade.contract} · {trade.symbol}</strong><small>#{trade.id} · {trade.buyTime}</small></div>
                        <div><b>{formatMoney(trade.stake, currency)}</b><small>Closed · P/L {formatMoney(trade.profit, currency)}</small></div>
                        <div><b>{formatMoney(trade.payout, currency)}</b><small>payout</small></div>
                    </article>
                )) : <p className='ta-manual-trader__empty'>No settled trades are available in the recent account history.</p>}
            </section>
            <footer className='ta-manual-trader__disclaimer'>Trading involves risk. Digit frequencies describe historical observations and do not predict the next outcome. Demo trading only in this integration stage.</footer>
        </main>
    );
};

export default observer(ManualTrader);
