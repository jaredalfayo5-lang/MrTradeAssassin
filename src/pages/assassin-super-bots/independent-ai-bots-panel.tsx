import React from 'react';
import { analyzeIndependentAIBots, INDEPENDENT_AI_BOT_COUNT, type IndependentBotAnalysis } from '@/services/independent-ai-bots.service';
import { getSuperAIMarketData } from '@/services/super-ai-engine';

type MarketOption = { symbol: string; display_name: string };
const number = (value: number | null) => value === null || !Number.isFinite(value) ? '—' : value.toFixed(3);

export default function IndependentAIBotsPanel({ markets }: { markets: MarketOption[] }) {
    const [symbol, setSymbol] = React.useState(markets[0]?.symbol || '');
    const [, refresh] = React.useReducer((value: number) => value + 1, 0);
    React.useEffect(() => {
        const timer = window.setInterval(refresh, 1500);
        return () => window.clearInterval(timer);
    }, []);
    React.useEffect(() => {
        if (markets.length && !markets.some(market => market.symbol === symbol)) setSymbol(markets[0].symbol);
    }, [markets, symbol]);
    const data = symbol ? getSuperAIMarketData(symbol) : null;
    const analyses: IndependentBotAnalysis[] = data
        ? analyzeIndependentAIBots(symbol, data.quotes, data.lastTickAt || data.updatedAt)
        : analyzeIndependentAIBots(symbol, [], 0);
    const ready = analyses.filter(item => item.status === 'READY').length;
    return <section className="as-panel as-independent" aria-label="Fifteen independent AI trading analysis bots">
        <div className="as-detail-head">
            <div>
                <div className="as-kicker">INDEPENDENT SPECIALIST ECOSYSTEM</div>
                <h3>15 NEW AI ANALYSIS BOTS</h3>
                <div className="as-sub">Fifteen separate strategy calculations. Each specialist reports its own evidence; none can authorize or execute a trade.</div>
            </div>
            <label className="as-market-select">DERIV MARKET
                <select value={symbol} onChange={event => setSymbol(event.target.value)} aria-label="Select market for independent AI bots">
                    {markets.map(market => <option key={market.symbol} value={market.symbol}>{market.display_name} · {market.symbol}</option>)}
                </select>
            </label>
        </div>
        <div className="as-independent-summary">
            <div><strong>{INDEPENDENT_AI_BOT_COUNT}</strong><span>INDEPENDENT ENGINES</span></div>
            <div><strong>{ready}/{INDEPENDENT_AI_BOT_COUNT}</strong><span>ANALYSIS READY</span></div>
            <div><strong>{data?.quotes.length || 0}/5,000</strong><span>LIVE TICKS</span></div>
            <div><strong>0</strong><span>EXECUTION AUTHORITY</span></div>
        </div>
        <div className="as-independent-grid">
            {analyses.map((bot, index) => <article className="as-independent-card" key={bot.id}>
                <div className="as-independent-card-head">
                    <span className="as-code">SPECIALIST {String(index + 1).padStart(2, '0')}</span>
                    <span className={`as-state ${bot.status === 'READY' ? 'on' : ''}`}>{bot.status}</span>
                </div>
                <h4>{bot.name}</h4>
                <p>{bot.specialty}</p>
                <div className="as-independent-bias">
                    <span>OBSERVED BIAS</span><strong>{bot.bias}</strong>
                    <span className="as-independent-score">EVIDENCE INDEX {number(bot.score)}</span>
                </div>
                <div className="as-independent-explanation">{bot.explanation}</div>
                <div className="as-independent-metrics">
                    {Object.entries(bot.metrics).slice(0, 4).map(([key, value]) => <div key={key}><span>{key.replace(/[A-Z]/g, match => ' ' + match).toUpperCase()}</span><b>{number(value)}</b></div>)}
                </div>
                <div className="as-intel-authority">ADVISORY ANALYSIS ONLY · NO SIGNAL AUTHORITY</div>
            </article>)}
        </div>
    </section>;
}
