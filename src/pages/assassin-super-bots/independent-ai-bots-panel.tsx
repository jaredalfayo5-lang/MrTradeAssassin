import React from 'react';
import { analyzeIndependentAIBots, INDEPENDENT_AI_BOT_COUNT, type IndependentBotAnalysis } from '@/services/independent-ai-bots.service';
import { getSuperAIMarketData } from '@/services/super-ai-engine';
import { getIndependentAIPerformance, recordIndependentAIPerformance } from '@/services/independent-ai-performance.service';
import { discoverIndependentDerivMarkets, watchIndependentDerivMarkets, getIndependentDerivFeedStatus, subscribeIndependentDerivTickObserver, type IndependentDerivMarket } from '@/services/independent-ai-market-feed.service';
import { analyzeIndependentBotContract } from '@/services/independent-ai-bot-contract-analysis.service';
import { getIndependentBotContractAssignment } from '@/services/independent-ai-bot-contract-assignments.service';
import { getIndependentContractValidation, observeIndependentContractTick } from '@/services/independent-ai-contract-forward-validation.service';
import { getAssassinSuperBotsEngine } from '@/pages/assassin-super-bots/engine';

type MarketOption = { symbol: string; display_name: string };
const number = (value: number | null) => value === null || !Number.isFinite(value) ? '—' : value.toFixed(3);
const familyLabel = (family: string) => ({ RISE_FALL: 'RISE / FALL', EVEN_ODD: 'EVEN / ODD', OVER_UNDER: 'OVER / UNDER', MATCHES_DIFFERS: 'MATCHES / DIFFERS' }[family] || family);

export default function IndependentAIBotsPanel({ markets, enabled }: { markets: MarketOption[]; enabled: boolean }) {
    const [catalog, setCatalog] = React.useState<IndependentDerivMarket[]>(markets.map(market => ({ ...market, market: 'Deriv', submarket: '', pip_size: 2 })));
    const [symbol, setSymbol] = React.useState(markets[0]?.symbol || '');
    const [feedStatus, setFeedStatus] = React.useState('Waiting for Deriv authorization…');
    const [, refresh] = React.useReducer((value: number) => value + 1, 0);
    React.useEffect(() => { const timer = window.setInterval(refresh, 1500); return () => window.clearInterval(timer); }, []);
    React.useEffect(() => {
        if (!enabled) { setFeedStatus('Authorize Deriv to discover all available markets.'); return; }
        let active = true;
        discoverIndependentDerivMarkets().then(items => {
            if (!active) return;
            setCatalog(items);
            if (items.length && !items.some(item => item.symbol === symbol)) setSymbol(items[0].symbol);
            setFeedStatus(`Discovering and warming ${items.length} active Deriv markets with bounded concurrency…`);
            watchIndependentDerivMarkets(items).then(() => {
                if (active) setFeedStatus(`Multi-market feed active: ${getIndependentDerivFeedStatus().subscribedMarkets} markets subscribed; historical ticks are warming in batches.`);
            }).catch(error => { if (active) setFeedStatus(error?.message || 'Multi-market feed could not start.'); });
        }).catch(error => { if (active) setFeedStatus(error?.message || 'Could not discover Deriv markets.'); });
        return () => { active = false; };
    }, [enabled, symbol]);
    React.useEffect(() => {
        if (!enabled || !symbol) return;
        let active = true;
        const selected = catalog.find(item => item.symbol === symbol);
        if (selected) watchIndependentDerivMarkets([selected]).then(() => {
            if (active) setFeedStatus(`Live analysis available for ${getIndependentDerivFeedStatus().subscribedMarkets} subscribed markets; selected: ${symbol}.`);
        }).catch(error => { if (active) setFeedStatus(error?.message || `Unable to connect ${symbol}.`); });
        return () => { active = false; };
    }, [enabled, symbol, catalog]);
    const data = symbol ? getSuperAIMarketData(symbol) : null;
    const selectedMarket = catalog.find(item => item.symbol === symbol);
    const analyses: IndependentBotAnalysis[] = React.useMemo(
        () => data ? analyzeIndependentAIBots(symbol, data.quotes, data.lastTickAt) : analyzeIndependentAIBots(symbol, [], 0),
        [symbol, data?.quotes, data?.lastTickAt, data?.lastQuote]
    );
    const contractAssessments = React.useMemo(
        () => analyses.map(bot => analyzeIndependentBotContract(bot.id, data?.quotes || [], selectedMarket?.pip_size ?? 2)),
        [analyses, data?.quotes, selectedMarket?.pip_size]
    );
    const ready = analyses.filter(item => item.status === 'READY').length;
    React.useEffect(() => subscribeIndependentDerivTickObserver((tickSymbol, quote, tickTime) => {
        const market = catalog.find(item => item.symbol === tickSymbol);
        if (!market) return;
        const marketData = getSuperAIMarketData(tickSymbol);
        if (!marketData) return;
        const marketAnalyses = analyzeIndependentAIBots(tickSymbol, marketData.quotes, marketData.lastTickAt);
        marketAnalyses.forEach(bot => {
            const assessment = analyzeIndependentBotContract(bot.id, marketData.quotes, market.pip_size);
            observeIndependentContractTick(assessment, tickSymbol, quote, tickTime, market.pip_size);
            void getAssassinSuperBotsEngine().executeIndependentSpecialistDemoTrade(assessment, { symbol: market.symbol, display_name: market.display_name, pip_size: market.pip_size }, tickTime).catch(error => {
                if (import.meta.env.DEV) console.debug('[Independent specialist] Demo execution gated:', error instanceof Error ? error.message : error);
            });
        });
    }), [catalog]);
    React.useEffect(() => { if (data?.lastTickAt && data.lastQuote) recordIndependentAIPerformance(analyses, data.lastQuote, data.lastTickAt); }, [symbol, data?.lastTickAt, data?.lastQuote, analyses]);
    return <>
        <style>{`.as-independent{margin-top:14px}.as-independent-summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin-top:14px}.as-independent-summary>div{background:#0a141b;border:1px solid #25443f;border-radius:10px;padding:11px}.as-independent-summary strong{display:block;color:#dfffe8;font-size:20px}.as-independent-summary span{display:block;color:#8ba3a2;font-size:9px;letter-spacing:.6px;margin-top:4px}.as-independent-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:14px}.as-independent-card{min-width:0;padding:13px;border:1px solid rgba(57,255,20,.18);border-radius:12px;background:linear-gradient(145deg,#12201f,#0a131b)}.as-independent-card-head{display:flex;justify-content:space-between;align-items:center;gap:6px}.as-independent-card h4{font-size:13px;margin:10px 0 4px;color:#e8fff0}.as-independent-card p{font-size:10px;color:#9fb4b1;min-height:28px;margin:0;line-height:1.45}.as-independent-bias{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px;padding:9px;background:#ffffff08;border-radius:8px}.as-independent-bias span{font-size:9px;color:#8ba3a2}.as-independent-bias strong{font-size:12px;color:#39ff14}.as-independent-score{margin-left:auto}.as-independent-explanation{font-size:10px;line-height:1.5;color:#bdcbc7;margin-top:9px;min-height:38px}.as-independent-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:10px}.as-independent-metrics>div{background:#ffffff06;border-radius:7px;padding:7px;min-width:0}.as-independent-metrics span{display:block;font-size:8px;color:#829b97;overflow-wrap:anywhere}.as-independent-metrics b{display:block;font-size:10px;color:#e1f8e9;margin-top:3px;overflow-wrap:anywhere}.as-independent-contract{margin-top:10px;padding:9px;border:1px solid #315047;border-radius:8px;background:#07120f}.as-independent-contract strong{display:block;color:#b9ffd0;font-size:11px}.as-independent-contract span{display:block;color:#a4b8b1;font-size:9px;line-height:1.45;margin-top:4px}.as-independent-card .as-intel-authority{margin-top:10px}@media(max-width:900px){.as-independent-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){.as-independent-grid{grid-template-columns:1fr}.as-independent-summary{grid-template-columns:repeat(2,minmax(0,1fr))}}`}</style>
        <section className="as-panel as-independent" aria-label="Fifteen independent contract-specific AI bots">
            <div className="as-detail-head">
                <div><div className="as-kicker">INDEPENDENT SPECIALIST ECOSYSTEM</div><h3>15 CONTRACT-SPECIFIC AI BOTS</h3><div className="as-sub">Each specialist is assigned one contract family and evaluates only that family's contract types. Analysis remains advisory until independently validated.</div></div>
                <label className="as-market-select">DERIV MARKET
                    <select value={symbol} onChange={event => setSymbol(event.target.value)} aria-label="Select market for independent AI bots">
                        {catalog.map(item => <option key={item.symbol} value={item.symbol}>{item.market} / {item.submarket} · {item.display_name} · {item.symbol}</option>)}
                    </select>
                </label>
            </div>
            <div className="as-status" role="status" aria-live="polite">{feedStatus}</div>
            <div className="as-independent-summary">
                <div><strong>{INDEPENDENT_AI_BOT_COUNT}</strong><span>INDEPENDENT BOTS</span></div>
                <div><strong>{ready}/{INDEPENDENT_AI_BOT_COUNT}</strong><span>PRICE ANALYSIS READY</span></div>
                <div><strong>{data?.quotes.length || 0}/5,000</strong><span>AVAILABLE TICKS</span></div>
                <div><strong>DEMO HOLD</strong><span>EXECUTION VALIDATION</span></div>
            </div>
            <div className="as-independent-grid">
                {analyses.map((bot, index) => {
                    const assignment = getIndependentBotContractAssignment(bot.id);
                    const contract = contractAssessments[index];
                    return <article className="as-independent-card" key={bot.id}>
                        <div className="as-independent-card-head"><span className="as-code">SPECIALIST {String(index + 1).padStart(2, '0')}</span><span className={`as-state ${bot.status === 'READY' ? 'on' : ''}`}>{bot.status}</span></div>
                        <h4>{bot.name}</h4><p>{assignment.specialty}</p>
                        <div className="as-independent-contract">
                            <strong>ASSIGNED: {familyLabel(assignment.family)}</strong>
                            <span>Permitted: {assignment.allowedContractTypes.join(' / ')}</span>
                            <span>{contract.status} · Candidate: {contract.contractType || 'HOLD'}{contract.barrier !== undefined ? ` · Barrier ${contract.barrier}` : ''}</span>
                            <span>Historical frequency: {contract.empiricalFrequency === null ? '—' : (contract.empiricalFrequency * 100).toFixed(1) + '%'} · Evidence index: {number(contract.evidenceIndex)}</span>
                            <span>{contract.explanation}</span>
                            {contract.contractType && (() => { const validation = getIndependentContractValidation(bot.id, symbol, contract.contractType!, contract.barrier); return <span>FORWARD TEST: {validation.settled} settled · {validation.hitRate === null ? 'collecting' : (validation.hitRate * 100).toFixed(1) + '% hit rate'} · 95% lower bound {validation.lowerConfidenceBound === null ? '—' : (validation.lowerConfidenceBound * 100).toFixed(1) + '%'} · DEMO GATE: 500+ outcomes + proposal edge required</span>; })()}
                        </div>
                        <div className="as-independent-bias"><span>PRICE BIAS</span><strong>{bot.bias}</strong><span className="as-independent-score">PRICE INDEX {number(bot.score)}</span></div>
                        <div className="as-independent-explanation">{bot.explanation}</div>
                        <div className="as-independent-metrics">{Object.entries(contract.metrics).slice(0, 4).map(([key, value]) => <div key={key}><span>{key.replace(/[A-Z]/g, match => ' ' + match).toUpperCase()}</span><b>{number(value)}</b></div>)}</div>
                        <div className="as-independent-explanation">DIRECTIONAL ALIGNMENT {getIndependentAIPerformance(bot.id).map(item => `${item.horizonMs / 1000}s: ${item.alignmentRate === null ? '—' : Math.round(item.alignmentRate * 100) + '%'} (${item.observations})`).join(' · ')}</div>
                        <div className="as-intel-authority">DEMO EXECUTION · 500-OUTCOME FORWARD-VALIDATION GATE</div>
                    </article>;
                })}
            </div>
        </section>
    </>;
}
