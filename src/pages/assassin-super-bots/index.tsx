import React from 'react';
import { useApiBase } from '@/hooks/useApiBase';
import { getAssassinSuperBotsEngine, AssassinBotId, EngineSnapshot } from './engine';
import { isDemoAccount } from '@/utils/account-helpers';
import { resetSuperAIModel, trainSuperAIFromQuotes } from './ai-prediction';

const BOT_DEFS: { id: AssassinBotId; name: string; subtitle: string; contracts: string; color: string; analysis: string }[] = [
    { id: 'over-under', name: 'ASSASSIN OVER / UNDER', subtitle: 'Digit threshold specialist', contracts: 'DIGITOVER · DIGITUNDER', color: '#e5b84b', analysis: 'Supervised ten-class tick-sequence model predicts next-digit probabilities; requires walk-forward holdout accuracy and Brier-score validation before Over/Under signals.' },
    { id: 'even-odd', name: 'ASSASSIN EVEN / ODD', subtitle: 'Digit parity specialist', contracts: 'DIGITEVEN · DIGITODD', color: '#62d6bd', analysis: 'The AI model estimates the next last-digit distribution and only signals parity when its validated probability clears the confidence threshold.' },
    { id: 'matches-differs', name: 'ASSASSIN MATCHES / DIFFERS', subtitle: 'Exact digit specialist', contracts: 'DIGITMATCH · DIGITDIFF', color: '#b39aff', analysis: 'The AI model predicts individual last-digit probabilities and abstains unless the predicted match/differ outcome passes validation and confidence gates.' },
    { id: 'rise-fall', name: 'ASSASSIN RISE / FALL', subtitle: 'Directional trend specialist', contracts: 'CALL · PUT', color: '#76b5ff', analysis: 'A separate supervised direction model learns from raw tick-sequence patterns and predicts short-horizon price direction; weak or unvalidated predictions are rejected.' },
];
const money = (value: number, currency = 'USD') => `${value < 0 ? '-' : ''}${currency} ${Math.abs(value).toFixed(2)}`;
const time = (value?: number) => value ? new Date(value).toLocaleString() : '—';

export default function AssassinSuperBots() {
    const { isAuthorized, authData, connectionStatus } = useApiBase();
    const [engine] = React.useState(() => getAssassinSuperBotsEngine());
    const [snapshot, setSnapshot] = React.useState<EngineSnapshot>(() => engine.snapshot());
    const [selected, setSelected] = React.useState<AssassinBotId>('over-under');
    const [error, setError] = React.useState('');
    const [liveAck, setLiveAck] = React.useState(false);
    const [liveUnlocked, setLiveUnlocked] = React.useState(false);
    const [showMarkets, setShowMarkets] = React.useState(false);
    const [historyFilter, setHistoryFilter] = React.useState<'ALL' | 'OPEN' | 'WON' | 'LOST'>('ALL');
    const [trainingSymbol, setTrainingSymbol] = React.useState('1HZ100V');
    const [trainingFile, setTrainingFile] = React.useState<File | null>(null);
    const [trainingStatus, setTrainingStatus] = React.useState('Upload historical tick data to train the shared engine for one market.');
    const [trainingBusy, setTrainingBusy] = React.useState(false);
    const isDemo = authData?.loginid ? isDemoAccount(authData.loginid) : authData?.is_virtual === 1;
    const isReal = !!isAuthorized && !isDemo;
    const trades = snapshot.trades;
    const wins = trades.filter(trade => trade.status === 'WON').length;
    const losses = trades.filter(trade => trade.status === 'LOST').length;
    const open = trades.filter(trade => trade.status === 'OPEN').length;
    const pnl = trades.filter(trade => trade.status === 'WON' || trade.status === 'LOST').reduce((sum, trade) => sum + Number(trade.profit || 0), 0);
    const activeBots = BOT_DEFS.filter(bot => snapshot.configs[bot.id].enabled).length;
    const selectedConfig = snapshot.configs[selected];

    React.useEffect(() => engine.subscribe(setSnapshot), [engine]);
    React.useEffect(() => { engine.setAccount(authData); }, [engine, authData]);
    React.useEffect(() => { setLiveAck(false); setLiveUnlocked(false); engine.setLiveUnlocked(false); }, [engine, authData?.loginid]);

    const start = async (id: AssassinBotId) => {
        setError('');
        try { await engine.startBot(id); }
        catch (reason: any) { setError(reason?.message || 'Unable to start this bot.'); }
    };
    const stop = (id: AssassinBotId) => { setError(''); engine.stopBot(id); };

    const trainSelectedMarket = async () => {
        if (!trainingFile || trainingBusy) return;
        setTrainingBusy(true);
        setTrainingStatus('Reading and validating the training dataset…');
        try {
            const raw = await trainingFile.text();
            const quotes = raw.split(/\\r?\\n/).map(line => line.trim()).filter(Boolean).map(line =>
                line.split(/[,;\\t]/).map(value => Number(value.trim().replace(/^['\"]|['\"]$/g, ''))).filter(Number.isFinite)
            ).filter(row => row.length > 0).map(row => row[row.length - 1]).filter(value => value > 0);
            if (quotes.length < 2050) throw new Error('The file contains ' + quotes.length + ' valid quote values. At least 2,050 are required.');
            const decimals = snapshot.markets.find(market => market.symbol === trainingSymbol)?.pip_size ?? 2;
            const result = trainSuperAIFromQuotes(trainingSymbol, quotes, decimals);
            setTrainingStatus('MODEL APPROVED · ' + result.symbol + ' · ' + result.quoteCount.toLocaleString() + ' quotes · digit holdout ' + (result.digitAccuracy * 100).toFixed(1) + '% / Brier ' + result.digitBrier.toFixed(4) + ' · direction holdout ' + (result.directionAccuracy * 100).toFixed(1) + '% / Brier ' + result.directionBrier.toFixed(4) + '. This trained model is now shared by all site modules in this browser.');
        } catch (reason: any) {
            setTrainingStatus('TRAINING REJECTED · ' + (reason?.message || 'Could not train this dataset.'));
        } finally {
            setTrainingBusy(false);
        }
    };

    return (
        <main className="assassin-super">
            <style>{`
                .assassin-super{--gold:#e5b84b;color:#edf2fa;background:radial-gradient(ellipse at 50% -20%,rgba(229,184,75,.14),transparent 48%),#080d16;padding:clamp(13px,2.5vw,30px);min-height:82vh;font-family:Inter,system-ui,sans-serif}
                .as-wrap{max-width:1480px;margin:auto}.as-panel{border:1px solid #273449;background:linear-gradient(155deg,#131d2c,#0c1420);border-radius:15px;padding:16px}
                .as-hero{display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap;padding:21px;border:1px solid rgba(229,184,75,.25);border-radius:18px;background:linear-gradient(115deg,rgba(229,184,75,.12),rgba(17,24,39,.96) 48%,#101827);box-shadow:0 18px 55px #0005}
                .as-brand{display:flex;align-items:center;gap:14px}.as-logo{width:68px;height:68px;object-fit:contain;border-radius:13px;background:#0b111b}.as-kicker{font-size:10px;letter-spacing:2.5px;color:var(--gold);font-weight:900}.as-title{font-size:clamp(25px,4vw,41px);font-weight:950;letter-spacing:-1.3px;margin:6px 0}.as-sub{color:#9ca9bb;font-size:12px;max-width:720px;line-height:1.6}
                .as-actions{display:flex;gap:9px;flex-wrap:wrap}.as-button{border:1px solid #3b4a60;border-radius:9px;padding:10px 14px;background:#172234;color:#eaf0f8;font-weight:850;font-size:11px;cursor:pointer}.as-button.gold{background:linear-gradient(135deg,#f2d27a,#c18b29);color:#17130a;border:0}.as-button.danger{border-color:#713743;background:#3a2027;color:#ffb5b5}.as-button:disabled{opacity:.45;cursor:not-allowed}
                .as-stats{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;margin:16px 0}.as-stat{border:1px solid #263246;background:#111b29;border-radius:12px;padding:13px}.as-stat span{display:block;color:#8795a9;font-size:10px;letter-spacing:.6px}.as-stat strong{display:block;font-size:21px;margin-top:6px}
                .as-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.as-card{position:relative;overflow:hidden;border:1px solid #273449;background:linear-gradient(155deg,#131d2c,#0c1420);border-radius:15px;padding:16px}.as-card.selected{border-color:var(--bot-color);box-shadow:0 0 0 1px color-mix(in srgb,var(--bot-color) 35%,transparent)}.as-card:before{content:'';position:absolute;inset:0 auto 0 0;width:3px;background:var(--bot-color)}.as-card-head{display:flex;justify-content:space-between;align-items:center;gap:8px}.as-code{font-size:10px;color:var(--bot-color);letter-spacing:1.8px;font-weight:900}.as-state{font-size:9px;border-radius:20px;padding:5px 8px;background:#263246;color:#aebbd0}.as-state.on{background:#153c34;color:#75e0c1}.as-card h3{font-size:15px;margin:12px 0 4px}.as-card p{font-size:11px;color:#9ca9bb;line-height:1.5;margin:0}.as-contract{font-size:10px;color:var(--bot-color);font-weight:900;letter-spacing:1px;margin-top:12px}.as-card-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:14px;flex-wrap:wrap}.as-mini{font-size:10px;color:#aab6c7}
                .as-detail{margin-top:13px}.as-detail-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.as-detail h3{margin:4px 0 0;font-size:15px}.as-fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:15px}.as-fields label{display:block;color:#8492a6;font-size:10px}.as-fields input{display:block;width:100%;box-sizing:border-box;margin-top:6px;border:1px solid #34445a;border-radius:8px;background:#0a111c;color:#fff;padding:10px}.as-market-toggle{width:100%;display:flex;justify-content:space-between;background:#111b2a;color:#dce5f2;border:1px solid #29384c;border-radius:9px;padding:12px;text-align:left;font-weight:800;cursor:pointer;margin-top:14px}.as-market-list{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;margin-top:8px}.as-market{font-size:10px;padding:9px;border:1px solid #2a374a;border-radius:8px;color:#b9c5d6}.as-tick{display:block;color:#77dfc0;font-size:10px;margin-top:4px}
                .as-safety{margin-top:13px;border:1px solid #665126;background:#2b2415;color:#e8d39a;border-radius:11px;padding:13px;font-size:10px;line-height:1.6}.as-error{margin-top:12px;border:1px solid #8b3030;background:#321b22;color:#ffb4b4;border-radius:10px;padding:11px;font-size:11px}.as-status{margin-top:12px;color:#a8b6c9;font-size:11px}.as-table-wrap{overflow-x:auto;margin-top:12px}.as-table{width:100%;border-collapse:collapse;min-width:780px;font-size:10px}.as-table th,.as-table td{text-align:left;padding:10px;border-bottom:1px solid #28364a;white-space:nowrap}.as-table th{color:#8594a8;font-weight:800}.as-empty{color:#8492a6;text-align:center;padding:22px;border:1px dashed #34445a;border-radius:10px;font-size:11px}.as-live{display:flex;align-items:flex-start;gap:8px;margin-top:10px;color:#f3c979;font-size:10px}.as-live input{margin-top:2px}
                @media(max-width:900px){.as-stats{grid-template-columns:repeat(3,minmax(0,1fr))}.as-market-list{grid-template-columns:repeat(2,minmax(0,1fr))}}
                @media(max-width:650px){.as-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.as-grid{grid-template-columns:1fr}.as-fields{grid-template-columns:1fr}.as-hero{padding:16px}.as-logo{width:54px;height:54px}.as-actions{width:100%}.as-actions .as-button{flex:1}}
            `}</style>
            <div className="as-wrap">
                <header className="as-hero">
                    <div className="as-brand"><img className="as-logo" src="/mrtradeassassin-logo.webp" alt="MrTradeAssassin logo" /><div><div className="as-kicker">MRTRADEASSASSIN · AUTONOMOUS TRADING SYSTEMS</div><h1 className="as-title">ASSASSIN SUPER BOTS</h1><div className="as-sub">Four independent contract specialists. Shared live Deriv feed, supervised AI tick-sequence prediction, chronological holdout validation and strongest-of-13 opportunity selection.</div></div></div>
                    <div className="as-actions"><span className="as-state">{isAuthorized ? (isDemo ? 'DEMO ACCOUNT' : 'REAL ACCOUNT') : 'NOT AUTHORIZED'}</span><button className="as-button danger" onClick={() => engine.emergencyStop()}>■ EMERGENCY STOP</button></div>
                </header>

                <section className="as-panel as-detail">
                    <div className="as-detail-head"><div><div className="as-kicker">CENTRAL MODEL CONTROL</div><h3>MRTRADEASSASSIN SUPER AI ENGINE · TRAINING CONSOLE</h3><div className="as-sub">Upload historical Deriv tick quotes and train the shared prediction model. Approved model weights are used by Assassin Super Bots, Dashboard Signal Center and AI Market Scanner in this browser.</div></div><span className="as-state">ONE SHARED ENGINE</span></div>
                    <div className="as-fields">
                        <label>Training market<select value={trainingSymbol} onChange={event => setTrainingSymbol(event.target.value)} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 6, border: '1px solid #34445a', borderRadius: 8, background: '#0a111c', color: '#fff', padding: 10 }}>{['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'].map(symbol => <option key={symbol} value={symbol}>{symbol}</option>)}</select></label>
                        <label>Historical tick CSV<input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={event => setTrainingFile(event.target.files?.[0] || null)} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 6, border: '1px solid #34445a', borderRadius: 8, background: '#0a111c', color: '#fff', padding: 8 }} /></label>
                        <div style={{ display: 'flex', alignItems: 'end', gap: 8, flexWrap: 'wrap' }}><button className="as-button gold" disabled={!trainingFile || trainingBusy} onClick={() => void trainSelectedMarket()}>{trainingBusy ? 'TRAINING…' : 'TRAIN & VALIDATE ENGINE'}</button><button className="as-button danger" disabled={trainingBusy} onClick={() => { resetSuperAIModel(trainingSymbol); setTrainingStatus('Manual model cleared for ' + trainingSymbol + '. The engine will return to its live-data training mode for this market.'); }}>RESET MARKET MODEL</button></div>
                    </div>
                    <div className="as-safety"><strong>Dataset format:</strong> one quote per line, or CSV rows where the final numeric column contains the market quote (for example, timestamp,quote). At least 2,050 valid quotes are required. The engine uses chronological training/holdout validation and rejects models that fail the existing accuracy and Brier-score gates. Model weights are saved in this browser's local storage; they are shared across modules here but are not synchronized to other devices or users.</div>
                    <div className="as-status" role="status">{trainingStatus}</div>
                </section>

                <section className="as-stats">
                    <div className="as-stat"><span>ACTIVE BOTS</span><strong>{activeBots} / 4</strong></div>
                    <div className="as-stat"><span>VERIFIED MARKETS</span><strong>{snapshot.markets.length || '—'} / 13</strong></div>
                    <div className="as-stat"><span>OPEN CONTRACTS</span><strong>{open}</strong></div>
                    <div className="as-stat"><span>CONFIRMED WINS</span><strong>{wins}</strong></div>
                    <div className="as-stat"><span>CONFIRMED LOSSES</span><strong>{losses}</strong></div>
                    <div className="as-stat"><span>REALIZED P/L</span><strong style={{ color: pnl >= 0 ? '#75e0c1' : '#ff9696' }}>{money(pnl, authData?.currency || 'USD')}</strong></div>
                </section>

                <section className="as-grid">
                    {BOT_DEFS.map((bot, index) => {
                        const config = snapshot.configs[bot.id];
                        const botTrades = trades.filter(trade => trade.botId === bot.id);
                        const botWins = botTrades.filter(trade => trade.status === 'WON').length;
                        const botLosses = botTrades.filter(trade => trade.status === 'LOST').length;
                        return <article key={bot.id} className={`as-card ${selected === bot.id ? 'selected' : ''}`} style={{ '--bot-color': bot.color } as React.CSSProperties & { '--bot-color': string }} onClick={() => setSelected(bot.id)}>
                            <div className="as-card-head"><span className="as-code">SPECIALIST 0{index + 1}</span><span className={`as-state ${config.enabled ? 'on' : ''}`}>{config.enabled ? 'SCANNING' : 'STANDBY'}</span></div>
                            <h3>{bot.name}</h3><p>{bot.subtitle}. {bot.analysis}</p><div className="as-contract">{bot.contracts}</div>
                            <div className="as-card-foot"><span className="as-mini">W {botWins} · L {botLosses} · {botTrades.length} trades</span>
                                {config.enabled ? <button className="as-button danger" onClick={event => { event.stopPropagation(); stop(bot.id); }}>STOP BOT</button> : <button className="as-button gold" disabled={!isAuthorized || (isReal && !liveUnlocked)} onClick={event => { event.stopPropagation(); void start(bot.id); }}>START BOT</button>}
                            </div>
                        </article>;
                    })}
                </section>

                <section className="as-panel as-detail">
                    <div className="as-detail-head"><div><div className="as-kicker">BOT CONFIGURATION</div><h3>{BOT_DEFS.find(bot => bot.id === selected)?.name}</h3></div><span className="as-state">NO MARTINGALE · MAX 3 OPEN PER BOT</span></div>
                    <div className="as-fields">
                        <label>Stake per contract ({authData?.currency || 'USD'})<input type="number" min="0.35" max="100" step="0.01" value={selectedConfig.stake} onChange={event => engine.updateConfig(selected, { stake: Number(event.target.value) })} /></label>
                        <label>Minimum AI confidence score (55–95)<input type="number" min="55" max="95" step="1" value={selectedConfig.minScore} onChange={event => engine.updateConfig(selected, { minScore: Number(event.target.value) })} /></label>
                        <label>Maximum concurrent contracts (1–3)<input type="number" min="1" max="3" step="1" value={selectedConfig.maxTrades} onChange={event => engine.updateConfig(selected, { maxTrades: Number(event.target.value) })} /></label>
                    </div>
                    <button className="as-market-toggle" onClick={() => setShowMarkets(!showMarkets)}>LIVE DERIV VOLATILITY MARKET FEED <span>{showMarkets ? '−' : '+'}</span></button>
                    {showMarkets && <div className="as-market-list">{snapshot.markets.length ? snapshot.markets.map(market => <div className="as-market" key={market.symbol}>{market.display_name}<span className="as-tick">{snapshot.ticks[market.symbol] !== undefined ? snapshot.ticks[market.symbol].toFixed(market.pip_size) : 'Waiting for tick'}</span></div>) : <div className="as-market">Market list loads when a bot is started.</div>}</div>}
                    {isReal && <div className="as-safety"><strong>REAL-MONEY MODE IS LOCKED BY DEFAULT.</strong> To unlock, confirm that you understand trades can lose the full stake, no strategy guarantees profit, and you are authorizing this app to place real Deriv contracts.</div>}
                    {isReal && <label className="as-live"><input type="checkbox" checked={liveAck} onChange={event => { setLiveAck(event.target.checked); setLiveUnlocked(false); engine.setLiveUnlocked(false); }} /> I explicitly authorize real-money automated trading on the currently selected Deriv account and accept the risk of losing each stake.</label>}
                    {isReal && <div style={{ marginTop: 9 }}><button className="as-button danger" disabled={!liveAck} onClick={() => { engine.setLiveUnlocked(true); setLiveUnlocked(true); setError(''); }}>UNLOCK LIVE TRADING FOR THIS SESSION</button></div>}
                    <div className="as-safety"><strong>AI prediction and safety:</strong> All four specialists now use a supervised machine-learning model trained on raw Deriv tick sequences. The model learns next-digit probabilities for Over/Under, Even/Odd and Matches/Differs, and short-horizon price direction for Rise/Fall. It uses a chronological training/holdout split and refuses to issue a signal unless minimum out-of-sample accuracy and Brier-score checks pass. At least 2,050 ticks per market are required before prediction; Deriv history warm-up requests up to 5,000 ticks. The displayed AI confidence is a model estimate, not a guaranteed win probability. Synthetic-index digit outcomes may be unpredictable; when the model cannot demonstrate holdout skill, the bot abstains. No indicator-voting or simple frequency heuristic authorizes trades. AI predictions are not yet independently proven profitable; validate on demo and review settlement performance before considering live use. Existing safeguards remain: configurable concurrent-contract limits, four-open-contract system cap, fixed stakes, live-account authorization and 2% per-trade live stake cap. Real-account purchases remain subject to Deriv OAuth trade-scope and account-match checks. The scanner runs in the browser session: keep the app tab open and connected; closing the tab stops new scans, although already-purchased Deriv contracts continue to settle.</div>
                    <div className="as-status">Connection: {String(connectionStatus)} · {snapshot.message}</div>
                    {!isAuthorized && <div className="as-error">Authorize a Deriv account in the main app before starting scanners. No orders can be sent while disconnected.</div>}
                    {error && <div className="as-error">{error}</div>}
                </section>

                <section className="as-panel as-detail">
                    <div className="as-detail-head"><div><div className="as-kicker">SETTLEMENT-VERIFIED RECORDS</div><h3>TRADING HISTORY</h3><div className="as-sub">Reset clears settled records and win/loss/P&amp;L totals. Open contracts remain visible until Deriv confirms settlement.</div></div><div className="as-actions"><span className="as-state">LOCAL BROWSER PERSISTENCE</span><button className="as-button danger" onClick={() => { if (window.confirm('Reset all settled Assassin Super Bots trade history and statistics to 00? Open contracts will be kept so their results can still be recorded.')) engine.resetTradeHistory(); }}>RESET TRADE HISTORY</button></div></div>
                    <div className="as-actions" style={{ marginTop: 12 }}>{(['ALL', 'OPEN', 'WON', 'LOST'] as const).map(filter => <button key={filter} className={`as-button ${historyFilter === filter ? 'gold' : ''}`} onClick={() => setHistoryFilter(filter)}>{filter}</button>)}</div>
                    <div className="as-table-wrap">{trades.filter(trade => historyFilter === 'ALL' || trade.status === historyFilter).length ? <table className="as-table"><thead><tr><th>TIME</th><th>BOT</th><th>MARKET</th><th>CONTRACT</th><th>STAKE</th><th>STATUS</th><th>PROFIT</th></tr></thead><tbody>{trades.filter(trade => historyFilter === 'ALL' || trade.status === historyFilter).map(trade => <tr key={trade.id}><td>{time(trade.purchasedAt)}</td><td>{trade.botId.toUpperCase()}</td><td>{trade.market}</td><td>{trade.contractType}{trade.barrier !== undefined ? ` ${trade.barrier}` : ''}</td><td>{money(trade.buyPrice, authData?.currency || 'USD')}</td><td><span className={`as-state ${trade.status === 'WON' ? 'on' : ''}`}>{trade.status}</span></td><td style={{ color: Number(trade.profit || 0) >= 0 ? '#75e0c1' : '#ff9696' }}>{trade.profit === undefined ? '—' : money(trade.profit, authData?.currency || 'USD')}</td></tr>)}</tbody></table> : <div className="as-empty">No trades in this filter. Records appear after Deriv confirms a purchase and settlement.</div>}</div>
                    <div className="as-safety">History is saved in this browser's local storage and survives reloads on this device/browser. It is not yet synchronized to a server or shared across devices because this repository has no configured trading-history database service.</div>
                </section>
            </div>
        </main>
    );
}
