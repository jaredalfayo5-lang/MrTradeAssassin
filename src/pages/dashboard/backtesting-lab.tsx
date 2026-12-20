import React from 'react';
import { runDirectionalBaselineBacktest, type BacktestResult } from '@/services/historical-backtest.service';

const panel: React.CSSProperties = { marginTop: 14, padding: 16, border: '1px solid #2b3b4e', borderRadius: 14, background: 'linear-gradient(145deg,#101b29,#080f19)', color: '#edf4fc' };
const metric: React.CSSProperties = { padding: 10, border: '1px solid #293a4e', borderRadius: 9, background: '#132235' };

export default function BacktestingLab() {
    const [raw, setRaw] = React.useState('');
    const [lookback, setLookback] = React.useState('10');
    const [result, setResult] = React.useState<BacktestResult | null>(null);
    const [error, setError] = React.useState('');

    const run = () => {
        const values = raw.split(/[\\s,;]+/).map(value => Number(value.trim())).filter(value => Number.isFinite(value) && value > 0);
        if (values.length < 20) {
            setError('Paste at least 20 positive tick prices, separated by commas, spaces, or new lines.');
            setResult(null);
            return;
        }
        setError('');
        setResult(runDirectionalBaselineBacktest(values, Number(lookback)));
    };

    return <section style={panel} aria-labelledby="mta-backtest-title">
        <span style={{ color: '#b7f34b', fontSize: 10, fontWeight: 900, letterSpacing: 2 }}>RESEARCH · OFFLINE REPLAY</span>
        <h2 id="mta-backtest-title" style={{ margin: '6px 0', fontSize: 20 }}>BACKTESTING LAB</h2>
        <p style={{ color: '#9eafc2', fontSize: 12, lineHeight: 1.5 }}>Paste historical tick prices to evaluate a simple directional baseline against the next observed tick. This is a research benchmark, not a Hybrid Engine signal or a trading bot.</p>
        <label htmlFor="mta-backtest-prices" style={{ display: 'block', margin: '12px 0 5px', fontSize: 11, fontWeight: 800 }}>HISTORICAL TICK PRICES</label>
        <textarea id="mta-backtest-prices" value={raw} onChange={event => setRaw(event.target.value)} rows={4} placeholder="100.12, 100.15, 100.11, 100.18…" style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', padding: 10, border: '1px solid #3b5068', borderRadius: 8, background: '#09131f', color: '#edf4fc', fontSize: 12 }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 9 }}>
            <label htmlFor="mta-backtest-lookback" style={{ fontSize: 11 }}>Lookback window</label>
            <input id="mta-backtest-lookback" type="number" min="5" max="100" value={lookback} onChange={event => setLookback(event.target.value)} style={{ width: 74, padding: 8, border: '1px solid #3b5068', borderRadius: 7, background: '#09131f', color: '#edf4fc' }} />
            <button type="button" onClick={run} style={{ padding: '9px 14px', border: 0, borderRadius: 7, background: '#b7f34b', color: '#0b1420', fontWeight: 900, cursor: 'pointer' }}>RUN OFFLINE BACKTEST</button>
        </div>
        {error && <p role="alert" style={{ color: '#ff9a9a', fontSize: 12 }}>{error}</p>}
        {result && <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(110px,1fr))', gap: 8, marginTop: 13 }}>
                <div style={metric}><small>Evaluated trades</small><strong style={{ display: 'block', fontSize: 20 }}>{result.trades}</strong></div>
                <div style={metric}><small>Win rate</small><strong style={{ display: 'block', fontSize: 20 }}>{result.winRate.toFixed(1)}%</strong></div>
                <div style={metric}><small>Wins / losses / ties</small><strong style={{ display: 'block', fontSize: 17 }}>{result.wins} / {result.losses} / {result.ties}</strong></div>
                <div style={metric}><small>Net directional points</small><strong style={{ display: 'block', fontSize: 20 }}>{result.netPoints.toFixed(0)}</strong></div>
                <div style={metric}><small>Max drawdown (points)</small><strong style={{ display: 'block', fontSize: 20 }}>{result.maxDrawdownPoints.toFixed(0)}</strong></div>
            </div>
            <p style={{ color: '#9eafc2', fontSize: 10, lineHeight: 1.5 }}>{result.samples} valid observations · lookback {result.lookback}. {result.disclaimer}</p>
        </>}
    </section>;
}
