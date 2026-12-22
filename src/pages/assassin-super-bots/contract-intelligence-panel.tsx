import React from 'react';
import { getAllSuperAIContractAnalyses, type ContractAnalysis, type ContractFamily } from '@/services/super-ai-engine';

const FAMILIES: { id: ContractFamily; label: string; subtitle: string }[] = [
    { id: 'rise-fall', label: 'RISE / FALL', subtitle: 'Price action' },
    { id: 'over-under', label: 'OVER / UNDER', subtitle: 'Barrier statistics' },
    { id: 'even-odd', label: 'EVEN / ODD', subtitle: 'Parity distribution' },
    { id: 'matches-differs', label: 'MATCHES / DIFFERS', subtitle: 'Digit repetition' },
];
const display = (value: number | null | undefined, digits = 2) =>
    value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(digits);
const metric = (analysis: ContractAnalysis, key: string) => analysis.metrics[key];
const percent = (value: number | null | undefined) => value === null || value === undefined ? '—' : `${(value * 100).toFixed(1)}%`;

export default function ContractIntelligencePanel({ markets }: { markets: { symbol: string; display_name: string }[] }) {
    const [symbol, setSymbol] = React.useState(markets[0]?.symbol || 'R_100');
    const [barrier, setBarrier] = React.useState(4);
    const [, refreshLiveAnalysis] = React.useReducer((version: number) => version + 1, 0);
    React.useEffect(() => {
        const timer = window.setInterval(refreshLiveAnalysis, 1000);
        return () => window.clearInterval(timer);
    }, []);
    React.useEffect(() => {
        if (markets.length && !markets.some(market => market.symbol === symbol)) setSymbol(markets[0].symbol);
    }, [markets, symbol]);
    const analyses = getAllSuperAIContractAnalyses(symbol, barrier);
    return <section className="as-panel as-intel" aria-label="Independent contract intelligence">
        <div className="as-detail-head">
            <div><div className="as-kicker">INDEPENDENT CONTRACT INTELLIGENCE</div><h3>FOUR SPECIALIST ANALYSIS ENGINES</h3>
                <div className="as-sub">Separate statistical and technical analysis paths. Findings are advisory—not approved trade signals.</div></div>
            <label className="as-market-select">MARKET
                <select value={symbol} onChange={event => setSymbol(event.target.value)} aria-label="Select market">
                    {markets.map(market => <option key={market.symbol} value={market.symbol}>{market.display_name} · {market.symbol}</option>)}
                </select>
            </label>
            <label className="as-market-select">DIGIT BARRIER
                <select value={barrier} onChange={event => setBarrier(Number(event.target.value))} aria-label="Select digit barrier">
                    {Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}
                </select>
            </label>
        </div>
        <div className="as-intel-grid">{FAMILIES.map(family => {
            const analysis = analyses[family.id];
            return <article className="as-intel-card" key={family.id}>
                <div className="as-intel-top"><div><span className="as-code">{family.subtitle.toUpperCase()}</span><h4>{family.label}</h4></div>
                    <span className={`as-state ${analysis?.status === 'READY' ? 'on' : ''}`}>{analysis?.status || 'NO FEED'}</span></div>
                <div className="as-intel-sample">{analysis?.sampleSize.toLocaleString() || 0} / 5,000 ticks in rolling window</div>
                {analysis?.status === 'READY' ? <div className="as-intel-metrics">
                    {family.id === 'rise-fall' ? <>
                        <div><span>RSI 14</span><strong>{display(metric(analysis, 'rsi14'), 1)}</strong></div>
                        <div><span>MACD</span><strong>{display(metric(analysis, 'macd'), 5)}</strong></div>
                        <div><span>EMA 9 / 21</span><strong>{display(metric(analysis, 'ema9'), 4)} / {display(metric(analysis, 'ema21'), 4)}</strong></div>
                        <div><span>MOMENTUM</span><strong>{display(metric(analysis, 'momentumPct'), 5)}%</strong></div>
                        <div><span>ATR PROXY</span><strong>{display(metric(analysis, 'atrProxy14'), 5)}</strong></div>
                        <div><span>DIRECTIONAL BIAS</span><strong>{String(analysis.observations.directionalBias || '—')}</strong></div>
                    </> : <>
                        <div><span>DIGIT ENTROPY</span><strong>{display(metric(analysis, 'digitEntropyBits'), 3)} bits</strong></div>
                        <div><span>ENTROPY NORMALIZED</span><strong>{display(metric(analysis, 'digitEntropyNormalized') as number * 100, 1)}%</strong></div>
                        <div><span>CHI-SQUARE</span><strong>{display(metric(analysis, 'chiSquareVsUniform'), 2)}</strong></div>
                        <div><span>REPEAT RATE</span><strong>{display((metric(analysis, 'repeatRate') as number) * 100, 1)}%</strong></div>
                        {family.id === 'even-odd' && <>
                            <div><span>EVEN / ODD</span><strong>{display((metric(analysis, 'evenFrequency') as number) * 100, 1)}% / {display((metric(analysis, 'oddFrequency') as number) * 100, 1)}%</strong></div>
                            <div><span>HISTORICAL NEXT PARITY</span><strong>{percent(metric(analysis, 'conditionalEvenFrequency'))} EVEN / {percent(metric(analysis, 'conditionalOddFrequency'))} ODD</strong></div>
                        </>}
                        {family.id === 'over-under' && <>
                            <div><span>OVER {barrier} / UNDER {barrier}</span><strong>{display((metric(analysis, 'overBarrierFrequency') as number) * 100, 1)}% / {display((metric(analysis, 'underBarrierFrequency') as number) * 100, 1)}%</strong></div>
                            <div><span>HISTORICAL NEXT BARRIER STATE</span><strong>{percent(metric(analysis, 'conditionalOverFrequency'))} OVER / {percent(metric(analysis, 'conditionalUnderFrequency'))} UNDER</strong></div>
                        </>}
                        {family.id === 'matches-differs' && <>
                            <div><span>LAST DIGIT / DOMINANT</span><strong>{String(analysis.observations.lastDigit ?? '—')} / {String(analysis.observations.dominantDigit ?? '—')}</strong></div>
                            <div><span>HISTORICAL NEXT DIGIT</span><strong>{percent(metric(analysis, 'conditionalMatchFrequency'))} MATCH / {percent(metric(analysis, 'conditionalDifferFrequency'))} DIFFER</strong></div>
                        </>}
                    </>}
                </div> : <div className="as-intel-wait">{analysis?.findings[0] || 'Waiting for live Deriv ticks.'}</div>}
                <ul className="as-intel-findings">{(analysis?.findings || []).slice(0, 3).map((finding, index) => <li key={index}>{finding}</li>)}</ul>
                <div className="as-intel-authority">SIGNAL AUTHORITY: NONE · MODEL APPROVAL REQUIRED</div>
            </article>;
        })}</div>
    </section>;
}
