import React from 'react';
import { useApiBase } from '@/hooks/useApiBase';
import { getAssassinSuperBotsEngine, AssassinBotId, EngineSnapshot } from './engine';
import { isConfirmedDemoAccount } from '@/utils/account-helpers';
import { parseStrategySettings } from '@/services/strategy-settings.service';
import { selectAccountTrades } from '@/services/account-trade-scope.service';
import { getHybridBestSignal, getLatestAIReview } from '@/services/super-ai-engine';
import ContractIntelligencePanel from './contract-intelligence-panel';
import IndependentAIBotsPanel from './independent-ai-bots-panel';

const BOT_DEFS: { id: AssassinBotId; name: string; subtitle: string; contracts: string; color: string; analysis: string }[] = [
    { id: 'over-under', name: 'ASSASSIN OVER / UNDER', subtitle: 'Digit threshold specialist', contracts: 'DIGITOVER · DIGITUNDER', color: '#e5b84b', analysis: 'AI Prediction Engine evaluates approved digit-model output against live technical alignment and adaptive regime stability before Over/Under signals.' },
    { id: 'even-odd', name: 'ASSASSIN EVEN / ODD', subtitle: 'Digit parity specialist', contracts: 'DIGITEVEN · DIGITODD', color: '#62d6bd', analysis: 'AI Prediction Engine checks approved parity-model output, technical context and adaptive regime stability before issuing a signal.' },
    { id: 'matches-differs', name: 'ASSASSIN MATCHES / DIFFERS', subtitle: 'Exact digit specialist', contracts: 'DIGITMATCH · DIGITDIFF', color: '#b39aff', analysis: 'AI Prediction Engine checks approved match/differ model output against the shared analysis and abstains when validation or regime conditions fail.' },
    { id: 'rise-fall', name: 'ASSASSIN RISE / FALL', subtitle: 'Directional trend specialist', contracts: 'CALL · PUT', color: '#76b5ff', analysis: 'AI Prediction Engine requires the approved directional model and technical direction to agree; weak, stale or unvalidated predictions are rejected.' },
];
const money = (value: number, currency = 'USD') => `${value < 0 ? '-' : ''}${currency} ${Math.abs(value).toFixed(2)}`;
const time = (value?: number) => value ? new Date(value).toLocaleString() : '—';

export default function AssassinSuperBots() {
    const { isAuthorized, authData, connectionStatus } = useApiBase();
    const [engine] = React.useState(() => getAssassinSuperBotsEngine());
    const [snapshot, setSnapshot] = React.useState<EngineSnapshot>(() => engine.snapshot());
    const [selected, setSelected] = React.useState<AssassinBotId>('over-under');
    const [error, setError] = React.useState('');
    const [showMarkets, setShowMarkets] = React.useState(false);
    const [historyFilter, setHistoryFilter] = React.useState<'ALL' | 'OPEN' | 'WON' | 'LOST'>('ALL');
    const [signalLoadStatus, setSignalLoadStatus] = React.useState('');
    const isDemo = !!isAuthorized && isConfirmedDemoAccount(authData);
    const isReal = !!isAuthorized && !isDemo;
    const activeLoginId = String((authData as any)?.loginid || '');
    const trades = selectAccountTrades(snapshot.trades, activeLoginId);
    const wins = trades.filter(trade => trade.status === 'WON').length;
    const losses = trades.filter(trade => trade.status === 'LOST').length;
    const open = trades.filter(trade => trade.status === 'OPEN').length;
    const pnl = trades.filter(trade => trade.status === 'WON' || trade.status === 'LOST').reduce((sum, trade) => sum + Number(trade.profit || 0), 0);
    const activeBots = BOT_DEFS.filter(bot => snapshot.configs[bot.id].enabled).length;
    const latestReviews = snapshot.markets.map(market => ({ market, review: getLatestAIReview(market.symbol, selected, activeLoginId) })).filter(item => item.review).sort((a, b) => (b.review?.reviewedAt || 0) - (a.review?.reviewedAt || 0)).slice(0, 5);
    const selectedConfig = snapshot.configs[selected];
    const [strategyTransferStatus, setStrategyTransferStatus] = React.useState('');
    const [autoStartStatus, setAutoStartStatus] = React.useState('');
    const autoStartAttempted = React.useRef('');
    const exportStrategySettings = () => {
        const payload = {
            format: 'mrtradeassassin-strategy-settings',
            version: 1,
            exportedAt: new Date().toISOString(),
            riskSettings: snapshot.riskSettings,
            configs: Object.fromEntries(BOT_DEFS.map(bot => {
                const config = snapshot.configs[bot.id];
                return [bot.id, { stake: config.stake, minScore: config.minScore, maxTrades: config.maxTrades }];
            })),
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'mrtradeassassin-strategy-settings.json';
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStrategyTransferStatus('Strategy settings exported. Bot enable states and trade history are not included.');
    };
    const importStrategySettings = (file?: File) => {
        if (!file) return;
        if (file.size > 64 * 1024) { setStrategyTransferStatus('Import rejected: settings file exceeds 64 KB.'); return; }
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const payload = parseStrategySettings(JSON.parse(String(reader.result || '{}')));
                // Parse and validate the complete file before changing any live settings.
                engine.updateRiskSettings(payload.riskSettings);
                BOT_DEFS.forEach(bot => engine.updateConfig(bot.id, payload.configs[bot.id]));
                setStrategyTransferStatus('Imported all four bot profiles and risk settings. All bots remain stopped; review limits before starting.');
            } catch (reason: any) {
                setStrategyTransferStatus(reason?.message || 'Could not read strategy settings.');
            }
        };
        reader.onerror = () => setStrategyTransferStatus('Could not read the selected file.');
        reader.readAsText(file);
    };

    React.useEffect(() => engine.subscribe(setSnapshot), [engine]);
    React.useEffect(() => {
        const handleLoadResult = (event: Event) => {
            const detail = (event as CustomEvent<{ ok?: boolean; message?: string }>).detail;
            setSignalLoadStatus(detail?.message || (detail?.ok ? 'Signal loaded.' : 'Signal could not be loaded.'));
        };
        window.addEventListener('trade-assassin:approved-signal-load-result', handleLoadResult);
        return () => window.removeEventListener('trade-assassin:approved-signal-load-result', handleLoadResult);
    }, []);
    const loadStrongestApprovedSignal = () => {
        setSignalLoadStatus('Checking current markets for an approved AI signal…');
        const candidates = snapshot.markets.map(market => ({ market, best: getHybridBestSignal(market.symbol) }))
            .filter(item => item.best?.decision.status === 'SIGNAL' && item.best.decision.prediction)
            .sort((a, b) => (b.best?.decision.prediction?.score || 0) - (a.best?.decision.prediction?.score || 0));
        const selectedSignal = candidates[0];
        if (!selectedSignal?.best?.decision.prediction) {
            setSignalLoadStatus('No approved signal is currently available. WATCH and rejected candidates cannot be loaded.');
            return;
        }
        const prediction = selectedSignal.best.decision.prediction;
        window.dispatchEvent(new CustomEvent('trade-assassin:load-approved-signal', {
            detail: {
                symbol: selectedSignal.market.symbol,
                contractType: prediction.type,
                barrier: prediction.barrier,
                predictedClass: prediction.predictedClass,
                botId: selectedSignal.best.botId,
            },
        }));
        setSignalLoadStatus('Approved signal found. Preparing native DBot Builder settings; no trade will be started.');
    };
    React.useEffect(() => {
        const selectHybridBot = (event: Event) => {
            const botId = String((event as CustomEvent<{ botId?: string }>).detail?.botId || '');
            if (BOT_DEFS.some(bot => bot.id === botId)) setSelected(botId as AssassinBotId);
        };
        window.addEventListener('trade-assassin:select-hybrid-bot', selectHybridBot);
        return () => window.removeEventListener('trade-assassin:select-hybrid-bot', selectHybridBot);
    }, []);
    React.useEffect(() => { engine.setAccount(authData); }, [engine, authData]);

    const start = async (id: AssassinBotId) => {
        setError('');
        try { await engine.startBot(id); }
        catch (reason: any) { setError(reason?.message || 'Unable to start this bot.'); }
    };
    const stop = (id: AssassinBotId) => { setError(''); engine.stopBot(id); };
    const startAllDemoBots = async () => {
        setError('');
        setAutoStartStatus('Connecting to Deriv demo and preparing the four automated bots…');
        try {
            await engine.startAllBots(15000);
            setAutoStartStatus('All four contract bots armed after the 15-second demo warm-up. Waiting for approved, fresh signals.');
        } catch (reason: any) {
            const message = reason?.message || 'Unable to start all demo bots.';
            setAutoStartStatus(message);
            setError(message);
        }
    };

    // User explicitly enabled demo testing: auto-arm the four existing contract
    // bots once per demo account after the engine's 15-second live-data warm-up.
    // Account validation, model approval, freshness, payout and risk gates remain
    // enforced by the engine before every purchase.
    React.useEffect(() => {
        if (!isDemo || !activeLoginId || autoStartAttempted.current === activeLoginId) return;
        autoStartAttempted.current = activeLoginId;
        setError('');
        setAutoStartStatus('Demo account verified. Preparing all four bots with a 15-second live-data warm-up…');
        void engine.startAllBots(15000).then(() => {
            setAutoStartStatus('All four contract bots armed after the 15-second demo warm-up. Waiting for approved, fresh signals.');
        }).catch((reason: any) => {
            const message = reason?.message || 'Unable to start all demo bots.';
            setAutoStartStatus(message);
            setError(message);
        });
    }, [engine, isDemo, activeLoginId]);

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
                .as-safety{margin-top:13px;border:1px solid #665126;background:#2b2415;color:#e8d39a;border-radius:11px;padding:13px;font-size:10px;line-height:1.6}.as-review{margin-top:13px;border:1px solid #30435b;background:#0d1724;border-radius:11px;padding:13px}.as-review-row{padding:10px 0;border-bottom:1px solid #263449}.as-review-row:last-child{border-bottom:0}.as-review-meta{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;color:#9aabc1;font-size:10px}.as-review-notes{margin:7px 0 0;padding-left:17px;color:#d4deeb;font-size:11px;line-height:1.55}.as-error{margin-top:12px;border:1px solid #8b3030;background:#321b22;color:#ffb4b4;border-radius:10px;padding:11px;font-size:11px}.as-status{margin-top:12px;color:#a8b6c9;font-size:11px}.as-table-wrap{overflow-x:auto;margin-top:12px}.as-table{width:100%;border-collapse:collapse;min-width:1040px;font-size:10px}.as-table th,.as-table td{text-align:left;padding:10px;border-bottom:1px solid #28364a;white-space:nowrap}.as-table th{color:#8594a8;font-weight:800}.as-empty{color:#8492a6;text-align:center;padding:22px;border:1px dashed #34445a;border-radius:10px;font-size:11px}.as-live{display:flex;align-items:flex-start;gap:8px;margin-top:10px;color:#f3c979;font-size:10px}.as-live input{margin-top:2px}
                .as-intel{margin-top:14px}.as-intel-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:15px}
                .as-intel-card{min-width:0;border:1px solid rgba(57,255,20,.2);border-radius:13px;padding:14px;background:linear-gradient(145deg,rgba(18,31,31,.92),rgba(9,17,25,.98))}
                .as-intel-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}.as-intel-card h4{font-size:14px;margin:5px 0 0;letter-spacing:.3px}.as-intel-sample{font-size:10px;color:#8fa6a6;margin-top:9px}
                .as-market-select{display:flex;flex-direction:column;gap:5px;font-size:9px;letter-spacing:1px;color:#8ca5a5;font-weight:800}.as-market-select select{max-width:100%;min-width:180px;background:#0a1318;color:#e8f3f1;border:1px solid #31504b;border-radius:8px;padding:9px}
                .as-intel-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:12px}.as-intel-metrics>div{min-width:0;border-radius:8px;background:rgba(255,255,255,.035);padding:9px}
                .as-intel-metrics span{display:block;color:#8ba3a2;font-size:9px;letter-spacing:.5px}.as-intel-metrics strong{display:block;color:#dfffe8;font-size:13px;overflow-wrap:anywhere;margin-top:4px}
                .as-intel-wait{margin-top:12px;border:1px dashed #3a5550;border-radius:8px;padding:12px;color:#b7c8c4;font-size:11px;line-height:1.5}
                .as-intel-findings{padding-left:16px;color:#9fb4b1;font-size:10px;line-height:1.55}.as-intel-authority{font-size:9px;letter-spacing:.5px;color:#f0ca78;border-top:1px solid #2b413d;padding-top:9px;margin-top:10px}

                @media(max-width:900px){.as-stats{grid-template-columns:repeat(3,minmax(0,1fr))}.as-market-list{grid-template-columns:repeat(2,minmax(0,1fr))}}
                @media(max-width:650px){.as-intel-grid{grid-template-columns:1fr}.as-market-select{width:100%}.as-market-select select{width:100%;min-width:0}.as-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.as-grid{grid-template-columns:1fr}.as-fields{grid-template-columns:1fr}.as-hero{padding:16px}.as-logo{width:54px;height:54px}.as-actions{width:100%}.as-actions .as-button{flex:1}}
            `}</style>
            <div className="as-wrap">
                <header className="as-hero">
                    <div className="as-brand"><img className="as-logo" src="/mrtradeassassin-logo.webp" alt="MrTradeAssassin logo" /><div><div className="as-kicker">MRTRADEASSASSIN · AUTONOMOUS TRADING SYSTEMS</div><h1 className="as-title">ASSASSIN SUPER BOTS</h1><div className="as-sub">Four contract families. One AI Prediction Engine combines approved model output, technical alignment and adaptive market-regime checks across the live Deriv feed.</div></div></div>
                    <div className="as-actions"><span className="as-state">{isAuthorized ? (isDemo ? 'DEMO ACCOUNT' : 'REAL ACCOUNT') : 'NOT AUTHORIZED'}</span><button className="as-button gold" disabled={!isAuthorized || !snapshot.markets.length} onClick={loadStrongestApprovedSignal}>LOAD APPROVED SIGNAL INTO DBOT</button><button className="as-button gold" disabled={!isDemo} onClick={() => void startAllDemoBots()}>START ALL DEMO BOTS · 15S WARM-UP</button><button className="as-button danger" onClick={() => engine.emergencyStop()}>■ EMERGENCY STOP</button></div>
                </header>

                {signalLoadStatus && <div className="as-status" role="status" aria-live="polite">{signalLoadStatus}</div>}
                {autoStartStatus && <div className="as-status" role="status" aria-live="polite">{autoStartStatus}</div>}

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
                                {config.enabled ? <button className="as-button danger" onClick={event => { event.stopPropagation(); stop(bot.id); }}>STOP BOT</button> : <button className="as-button gold" disabled={!isDemo} onClick={event => { event.stopPropagation(); void start(bot.id); }}>START BOT</button>}
                            </div>
                        </article>;
                    })}
                </section>

                <ContractIntelligencePanel markets={snapshot.markets} />
                <IndependentAIBotsPanel markets={snapshot.markets} enabled={isAuthorized} />

                <section className="as-panel as-detail">
                    <div className="as-detail-head"><div><div className="as-kicker">BOT CONFIGURATION</div><h3>{BOT_DEFS.find(bot => bot.id === selected)?.name}</h3></div><span className="as-state">NO MARTINGALE · MAX 3 OPEN PER BOT</span></div>
                    <div className="as-actions" style={{ marginTop: 14 }}>
                        <span className="as-mini">QUICK RISK PRESETS</span>
                        <button className="as-button" type="button" onClick={() => engine.updateConfig(selected, { stake: Math.min(0.5, snapshot.riskSettings.maxStake), minScore: 85, maxTrades: 1 })}>CONSERVATIVE · 85 SCORE</button>
                        <button className="as-button" type="button" onClick={() => engine.updateConfig(selected, { stake: Math.min(1, snapshot.riskSettings.maxStake), minScore: 75, maxTrades: 1 })}>STANDARD · 75 SCORE</button>
                        <button className="as-button" type="button" onClick={() => engine.updateConfig(selected, { stake: Math.min(1, snapshot.riskSettings.maxStake), minScore: 90, maxTrades: 1 })}>STRICT · 90 SCORE</button>
                    </div>
                    <div className="as-actions" style={{ marginTop: 14 }}>
                        <button className="as-button" type="button" onClick={exportStrategySettings}>EXPORT STRATEGY SETTINGS</button>
                        <label className="as-button" style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>IMPORT SETTINGS JSON<input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={event => { importStrategySettings(event.target.files?.[0]); event.currentTarget.value = ''; }} /></label>
                    </div>
                    {strategyTransferStatus && <div className="as-status" role="status">{strategyTransferStatus}</div>}
                    <div className="as-fields">
                        <label>Stake per contract ({authData?.currency || 'USD'})<input type="number" min="0.35" max="100" step="0.01" value={selectedConfig.stake} onChange={event => engine.updateConfig(selected, { stake: Number(event.target.value) })} /></label>
                        <label>Minimum AI confidence score (55–95)<input type="number" min="55" max="95" step="1" value={selectedConfig.minScore} onChange={event => engine.updateConfig(selected, { minScore: Number(event.target.value) })} /></label>
                        <label>Maximum concurrent contracts (1–3)<input type="number" min="1" max="3" step="1" value={selectedConfig.maxTrades} onChange={event => engine.updateConfig(selected, { maxTrades: Number(event.target.value) })} /></label>
                    </div>
                    <button className="as-market-toggle" onClick={() => setShowMarkets(!showMarkets)}>LIVE DERIV VOLATILITY MARKET FEED <span>{showMarkets ? '−' : '+'}</span></button>
                    {showMarkets && <div className="as-market-list">{snapshot.markets.length ? snapshot.markets.map(market => <div className="as-market" key={market.symbol}>{market.display_name}<span className="as-tick">{snapshot.ticks[market.symbol] !== undefined ? snapshot.ticks[market.symbol].toFixed(market.pip_size) : 'Waiting for tick'}</span></div>) : <div className="as-market">Market list loads when a bot is started.</div>}</div>}
                    <div className="as-safety"><strong>DEMO-ONLY TEST MODE.</strong> Automated purchases require Deriv's virtual-account flag and a recognized demo login ID. The account is checked before scanning, before requesting a proposal, and again immediately before purchase. Real-money accounts are rejected; there is no live-trading unlock in this build.</div>
                    {isReal && <div className="as-error">This is a real Deriv account. Automated trading is disabled. Switch to a verified demo account to run tests.</div>}
                    <div className="as-safety"><strong>AI prediction and safety:</strong> All four specialists now use a supervised machine-learning model trained on raw Deriv tick sequences. The model learns next-digit probabilities for Over/Under, Even/Odd and Matches/Differs, and short-horizon price direction for Rise/Fall. It uses a chronological training/holdout split and refuses to issue a signal unless minimum out-of-sample accuracy and Brier-score checks pass. A fresh 27-tick feature window is required for inference; a market must also have an approved server-trained model. Model training requires at least 1,500 historical ticks and chronological holdout checks; Deriv history warm-up requests up to 5,000 ticks. The displayed AI confidence is a model estimate, not a guaranteed win probability. Synthetic-index digit outcomes may be unpredictable; when the model cannot demonstrate holdout skill, the bot abstains. No indicator-voting or simple frequency heuristic authorizes trades. AI predictions are not yet independently proven profitable; validate on demo and review settlement performance before considering live use. Demo test safeguards remain active: configurable concurrent-contract limits, four-open-contract system cap, fixed stakes, account-match checks and proposal payout validation. Live trading is disabled in this release. The scanner runs in the browser session: keep the app tab open and connected; closing the tab stops new scans, although already-purchased Deriv contracts continue to settle.</div>
                    <section className="as-review" aria-live="polite">
                        <div className="as-kicker">ASYNC OPENAI DIAGNOSTICS · ADVISORY ONLY</div>
                        <h3 style={{ margin: '5px 0 2px', fontSize: 14 }}>LATEST MODEL AUDIT — {selected.toUpperCase()}</h3>
                        <div className="as-mini">Reviews inspect model quality and anomalies only. They cannot create, modify or authorize a trading signal.</div>
                        {latestReviews.length ? latestReviews.map(({ market, review }) => <div className="as-review-row" key={market.symbol}>
                            <div className="as-review-meta"><strong>{market.display_name} · {market.symbol}</strong><span>{review?.assessment?.replace(/_/g, ' ')} · {time(review?.reviewedAt)}</span></div>
                            {review?.notes.length ? <ul className="as-review-notes">{review.notes.map((note, index) => <li key={index}>{note}</li>)}</ul> : <div className="as-mini">No anomaly notes returned.</div>}
                        </div>) : <div className="as-empty" style={{ marginTop: 10 }}>No completed OpenAI audit for this contract family yet. Reviews are requested asynchronously after an approved signal and may be unavailable until the server-side OpenAI service and audit ledger are configured.</div>}
                    </section>
                    <div className="as-stats" aria-label="Live bot engine diagnostics">
                        <div className="as-stat"><span>AVAILABLE STREAMS</span><strong>{snapshot.diagnostics.availableStreams}/{snapshot.diagnostics.expectedMarkets || 13}</strong></div>
                        <div className="as-stat"><span>FRESH MARKETS</span><strong>{snapshot.diagnostics.freshMarkets}/{snapshot.diagnostics.expectedMarkets}</strong></div>
                        <div className="as-stat"><span>STALE MARKETS</span><strong>{snapshot.diagnostics.staleMarkets}</strong></div>
                        <div className="as-stat"><span>SUBSCRIPTION FAILURES</span><strong>{snapshot.diagnostics.failedSubscriptions}</strong></div>
                        <div className="as-stat"><span>HISTORY WARM-UP</span><strong>{snapshot.diagnostics.historyReadyMarkets}/{snapshot.diagnostics.expectedMarkets}</strong></div>
                        <div className="as-stat"><span>APPROVED MODELS</span><strong>{snapshot.diagnostics.approvedModels}</strong></div>
                    </div>
                    <div className="as-status">Connection: {String(connectionStatus)} · {snapshot.message} · Last tick: {snapshot.diagnostics.lastTickAt ? `${Math.max(0, Math.round((Date.now() - snapshot.diagnostics.lastTickAt) / 1000))}s ago` : 'not received'} · Startup: {snapshot.diagnostics.startupDurationMs === null ? 'in progress / not measured' : `${snapshot.diagnostics.startupDurationMs} ms`}</div>
                    {!isAuthorized && <div className="as-error">Authorize a Deriv account in the main app before starting scanners. No orders can be sent while disconnected.</div>}
                    {error && <div className="as-error">{error}</div>}
                </section>

                <section className="as-panel as-detail">
                    <div className="as-detail-head"><div><div className="as-kicker">SETTLEMENT-VERIFIED RECORDS</div><h3>TRADING HISTORY</h3><div className="as-sub">Reset clears settled records and win/loss/P&amp;L totals. Open contracts remain visible until Deriv confirms settlement.</div></div><div className="as-actions"><span className="as-state">LOCAL BROWSER PERSISTENCE</span><button className="as-button danger" onClick={() => { if (window.confirm("Reset this Deriv account's settled Assassin Super Bots history and statistics to 00? Its open contracts will be kept, and other account histories will be preserved.")) engine.resetTradeHistory(); }}>RESET TRADE HISTORY</button></div></div>
                    <div className="as-actions" style={{ marginTop: 12 }}>{(['ALL', 'OPEN', 'WON', 'LOST'] as const).map(filter => <button key={filter} className={`as-button ${historyFilter === filter ? 'gold' : ''}`} onClick={() => setHistoryFilter(filter)}>{filter}</button>)}</div>
                    <div className="as-table-wrap">{trades.filter(trade => historyFilter === 'ALL' || trade.status === historyFilter).length ? <table className="as-table"><thead><tr><th>TIME</th><th>BOT</th><th>MARKET</th><th>CONTRACT</th><th>STAKE</th><th>STATUS</th><th>PROFIT</th><th>SIGNAL→BUY</th><th>PROPOSAL</th><th>BUY</th></tr></thead><tbody>{trades.filter(trade => historyFilter === 'ALL' || trade.status === historyFilter).map(trade => <tr key={trade.id}><td>{time(trade.purchasedAt)}</td><td>{trade.botId.toUpperCase()}</td><td>{trade.market}</td><td>{trade.contractType}{trade.barrier !== undefined ? ` ${trade.barrier}` : ''}</td><td>{money(trade.buyPrice, authData?.currency || 'USD')}</td><td><span className={`as-state ${trade.status === 'WON' ? 'on' : ''}`}>{trade.status}</span></td><td style={{ color: Number(trade.profit || 0) >= 0 ? '#75e0c1' : '#ff9696' }}>{trade.profit === undefined ? '—' : money(trade.profit, authData?.currency || 'USD')}</td><td>{trade.signalToPurchaseMs === undefined ? '—' : `${trade.signalToPurchaseMs} ms`}</td><td>{trade.proposalLatencyMs === undefined ? '—' : `${trade.proposalLatencyMs} ms`}</td><td>{trade.buyLatencyMs === undefined ? '—' : `${trade.buyLatencyMs} ms`}</td></tr>)}</tbody></table> : <div className="as-empty">No trades in this filter. Records appear after Deriv confirms a purchase and settlement.</div>}</div>
                    <div className="as-safety">History is saved in this browser's local storage and survives reloads on this device/browser. It is not yet synchronized to a server or shared across devices because this repository has no configured trading-history database service.</div>
                </section>
            </div>
        </main>
    );
}
