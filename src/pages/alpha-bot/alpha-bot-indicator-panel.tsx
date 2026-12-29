import { useEffect, useMemo, useState } from 'react';
import { analyzeTechnicalIndicators, type TechnicalIndicatorSignal } from '@/services/technical-indicator-signal-provider';
import { getSuperAIMarketData } from '@/services/super-ai-engine';

type Props = { symbols: string[] };

const AlphaBotIndicatorPanel = ({ symbols }: Props) => {
    const [signals, setSignals] = useState<TechnicalIndicatorSignal[]>([]);
    const [lastCheckedAt, setLastCheckedAt] = useState(0);
    const uniqueSymbols = useMemo(() => [...new Set([...symbols, '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V', 'R_10', 'R_25', 'R_50', 'R_75', 'R_100'])].slice(0, 20), [symbols]);

    useEffect(() => {
        let mounted = true;
        const refresh = () => {
            const now = Date.now();
            const next: TechnicalIndicatorSignal[] = [];
            for (const symbol of uniqueSymbols) {
                const market = getSuperAIMarketData(symbol);
                if (!market) continue;
                const signal = analyzeTechnicalIndicators(symbol, market.quotes, now, market.lastTickAt);
                if (signal) next.push({ ...signal, qualified: false });
            }
            next.sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));
            if (mounted) {
                setSignals(next);
                setLastCheckedAt(now);
            }
        };
        refresh();
        const timer = window.setInterval(refresh, 5000);
        return () => {
            mounted = false;
            window.clearInterval(timer);
        };
    }, [uniqueSymbols]);

    return (
        <section className="alpha-bot__indicator-review" aria-live="polite">
            <div className="alpha-bot__panel-heading">
                <div><span className="alpha-bot__eyebrow">INDEPENDENT TECHNICAL ANALYSIS</span><h3>Indicator signal feed</h3></div>
                <span className="alpha-bot__pill">5-SECOND REFRESH</span>
            </div>
            <p className="alpha-bot__panel-footnote">EMA 9/21/50, RSI 14, MACD, Bollinger midline and momentum alignment. Rise/Fall only. Signals are advisory; scores are not calibrated probabilities and cannot authorize purchases.</p>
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
                            <small>RSI {signal.indicators.rsi14.toFixed(1)} · ADX proxy {signal.indicators.adx14.toFixed(1)} · ATR {signal.indicators.atr14.toPrecision(5)}</small>
                        </article>
                    ))}
                </div>
            ) : (
                <div className="alpha-bot__market-placeholder">
                    <strong>{uniqueSymbols.length ? 'No aligned fresh Rise/Fall setup' : 'Waiting for shared live market symbols'}</strong>
                    <p>At least 60 valid observations and a fresh market tick are required. No signal is forced when indicator conditions disagree.</p>
                </div>
            )}
            <small className="alpha-bot__panel-footnote">Last checked: {lastCheckedAt ? new Date(lastCheckedAt).toLocaleTimeString() : 'Waiting'} · {uniqueSymbols.length} shared markets monitored.</small>
        </section>
    );
};

export default AlphaBotIndicatorPanel;
