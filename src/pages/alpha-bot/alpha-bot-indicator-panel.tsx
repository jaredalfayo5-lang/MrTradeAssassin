import { useEffect, useMemo, useState } from 'react';
import { analyzeTechnicalIndicators, type TechnicalIndicatorSignal } from '@/services/technical-indicator-signal-provider';
import { getSuperAIMarketData } from '@/services/super-ai-engine';

type Props = { symbols: string[]; onSignalsChange?: (signals: TechnicalIndicatorSignal[]) => void };

const REQUIRED_VOLATILITY_MARKETS = [
    '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V',
    'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
];

const AlphaBotIndicatorPanel = ({ symbols, onSignalsChange }: Props) => {
    const [signals, setSignals] = useState<TechnicalIndicatorSignal[]>([]);
    const [liveMarketCount, setLiveMarketCount] = useState(0);
    const [lastCheckedAt, setLastCheckedAt] = useState(0);
    const uniqueSymbols = useMemo(
        () => [...new Set([...symbols, ...REQUIRED_VOLATILITY_MARKETS])].slice(0, 20),
        [symbols],
    );

    useEffect(() => {
        let mounted = true;
        const refresh = () => {
            const now = Date.now();
            const next: TechnicalIndicatorSignal[] = [];
            let freshMarkets = 0;
            for (const symbol of uniqueSymbols) {
                const market = getSuperAIMarketData(symbol);
                if (!market) continue;
                const hasFreshHistory = market.quotes.length >= 60
                    && Number.isFinite(market.lastTickAt)
                    && market.lastTickAt > 0
                    && now - market.lastTickAt <= 15_000
                    && market.lastTickAt <= now + 2_000;
                if (hasFreshHistory) freshMarkets++;
                const signal = analyzeTechnicalIndicators(symbol, market.quotes, now, market.lastTickAt);
                if (signal) next.push({ ...signal, qualified: false });
            }
            next.sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));
            if (mounted) {
                setSignals(next);
                onSignalsChange?.(next);
                setLiveMarketCount(freshMarkets);
                setLastCheckedAt(now);
            }
        };
        refresh();
        const timer = window.setInterval(refresh, 5000);
        return () => {
            mounted = false;
            window.clearInterval(timer);
        };
    }, [uniqueSymbols, onSignalsChange]);

    return (
        <section className="alpha-bot__indicator-review" aria-live="polite">
            <div className="alpha-bot__panel-heading">
                <div><span className="alpha-bot__eyebrow">INDEPENDENT TECHNICAL ANALYSIS</span><h3>Indicator signal feed</h3></div>
                <span className="alpha-bot__pill">5-SECOND REFRESH</span>
            </div>
            <p className="alpha-bot__panel-footnote">EMA 9/21/50, RSI 14, MACD, Bollinger midline, close-to-close volatility and directional efficiency. Rise/Fall only. Signals are advisory; scores are not calibrated probabilities and cannot authorize purchases.</p>
            {signals.length > 0 ? (
                <div className="alpha-bot__candidate-list">
                    {signals.slice(0, 8).map(signal => (
                        <article className="alpha-bot__candidate" key={signal.symbol + ':' + signal.contractType}>
                            <div><strong>{signal.symbol} · {signal.direction}</strong><small>Technical indicators v{signal.providerVersion} · {new Date(signal.generatedAt).toLocaleTimeString()}</small></div>
                            <div className="alpha-bot__candidate-meta">
                                <b>{signal.contractType} · {signal.score}/100 heuristic score</b>
                                <span className="is-watch">ADVISORY · NO PURCHASE</span>
                            </div>
                            <p>{signal.confirmations.join(' · ')}</p>
                            <small>RSI {signal.indicators.rsi14.toFixed(1)} · Trend efficiency {signal.indicators.trendEfficiency14.toFixed(1)}% · Mean absolute tick change {signal.indicators.meanAbsoluteChange14.toPrecision(5)}</small>
                        </article>
                    ))}
                </div>
            ) : (
                <div className="alpha-bot__market-placeholder">
                    <strong>{liveMarketCount === 0 ? 'Waiting for fresh shared market data' : 'No aligned fresh Rise/Fall setup'}</strong>
                    <p>{liveMarketCount === 0
                        ? 'The watchlist is configured, but no monitored market currently has at least 60 observations and a tick within the last 15 seconds.'
                        : 'No setup currently meets the indicator alignment rules. At least 60 valid observations and a fresh market tick are required; no signal is forced.'}</p>
                </div>
            )}
            <small className="alpha-bot__panel-footnote">Last checked: {lastCheckedAt ? new Date(lastCheckedAt).toLocaleTimeString() : 'Waiting'} · Fresh data: {liveMarketCount}/{uniqueSymbols.length} markets · Watchlist: {uniqueSymbols.length}.</small>
        </section>
    );
};

export default AlphaBotIndicatorPanel;
