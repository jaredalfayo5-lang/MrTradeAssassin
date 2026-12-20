import React from 'react';
import { getAssassinSuperBotsEngine, type EngineSnapshot } from '../assassin-super-bots/engine';
import { useApiBase } from '@/hooks/useApiBase';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { isConfirmedDemoAccount } from '@/utils/account-helpers';
import { selectAccountTrades } from '@/services/account-trade-scope.service';
import { compareBotPerformance } from '@/services/bot-performance.service';

const money = (value: number, currency: string) => `${currency} ${value.toFixed(2)}`;
const number = (value: number) => new Intl.NumberFormat().format(value);

export default function CommandCenter() {
    const { authData, isAuthorized, connectionStatus } = useApiBase();
    const [engine] = React.useState(() => getAssassinSuperBotsEngine());
    const [snapshot, setSnapshot] = React.useState<EngineSnapshot>(() => engine.snapshot());

    React.useEffect(() => engine.subscribe(setSnapshot), [engine]);
    // Clear the engine's active account on logout as well as setting it on login.
    React.useEffect(() => { engine.setAccount(authData || null); }, [engine, authData]);

    const loginId = String(authData?.loginid || '');
    const accountTrades = selectAccountTrades(snapshot.trades, loginId);
    const settled = accountTrades.filter(trade => trade.status === 'WON' || trade.status === 'LOST');
    const wins = settled.filter(trade => trade.status === 'WON').length;
    const losses = settled.filter(trade => trade.status === 'LOST').length;
    const open = accountTrades.filter(trade => trade.status === 'OPEN').length;
    const pnl = settled.reduce((sum, trade) => sum + Number(trade.profit || 0), 0);
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const dailyPnl = settled.filter(trade => (trade.settledAt || 0) >= dayStart.getTime()).reduce((sum, trade) => sum + Number(trade.profit || 0), 0);
    const winRate = settled.length ? (wins / settled.length) * 100 : 0;
    const activeBots = Object.values(snapshot.configs).filter(config => config.enabled).length;
    const botPerformance = compareBotPerformance(settled);
    const recentTrades = accountTrades.slice(0, 8);
    const demo = !!isAuthorized && isConfirmedDemoAccount(authData);
    const connected = connectionStatus === CONNECTION_STATUS.OPENED && !!isAuthorized;
    const currency = authData?.currency || 'USD';
    const balance = Number(authData?.balance);
    const balanceLabel = Number.isFinite(balance) ? money(balance, currency) : 'Unavailable';
    const exportJournal = () => {
        const columns = ['purchasedAt', 'botId', 'symbol', 'market', 'contractType', 'barrier', 'score', 'buyPrice', 'profit', 'status', 'contractId', 'settledAt'];
        const cell = (value: unknown) => {
            const raw = String(value ?? '');
            // Neutralize spreadsheet formula injection in user-controlled text fields.
            const safe = typeof value === 'string' && /^[=+@\t\r]/.test(raw) ? `'${raw}` : raw;
            return `"${safe.replace(/"/g, '""')}"`;
        };
        const csv = [columns.join(','), ...accountTrades.map(trade => columns.map(key => cell((trade as any)[key])).join(','))].join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `mrtradeassassin-trade-journal-${loginId || 'account'}.csv`;
        link.click();
        // Keep the object URL alive until the browser has started the download.
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    return (
        <section className="mta-command" aria-labelledby="mta-command-title">
            <style>{`
                .mta-command{margin:0 auto 18px;max-width:1480px;padding:clamp(14px,2vw,22px);border:1px solid #2b3b4e;border-radius:16px;color:#edf4fc;background:radial-gradient(ellipse at 90% 0%,rgba(53,214,232,.10),transparent 34%),linear-gradient(145deg,#101b29,#080f19);font-family:Inter,system-ui,sans-serif}
                .mta-command__head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}.mta-command__eyebrow{color:#b7f34b;font-size:10px;font-weight:900;letter-spacing:2px}.mta-command h2{margin:6px 0;font-size:clamp(19px,2.6vw,27px);letter-spacing:-.5px}.mta-command__sub{margin:0;color:#9eafc2;font-size:12px;line-height:1.55;max-width:720px}
                .mta-command__status{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.mta-command__pill{padding:7px 10px;border-radius:30px;border:1px solid #3b5068;background:#152438;color:#c8d7e8;font-size:10px;font-weight:850}.mta-command__pill--good{border-color:#267b58;background:#123629;color:#8cf0bf}.mta-command__pill--warn{border-color:#856a2f;background:#332a18;color:#f3d48a}
                .mta-command__metrics{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:9px;margin-top:16px}.mta-command__metric{min-width:0;padding:12px;border:1px solid #293a4e;border-radius:11px;background:rgba(16,29,44,.9)}.mta-command__metric span{display:block;color:#92a4b8;font-size:10px}.mta-command__metric strong{display:block;margin-top:7px;color:#f4f8fc;font-size:clamp(15px,2vw,21px);overflow-wrap:anywhere}.mta-command__metric strong.positive{color:#8ce5b7}.mta-command__metric strong.negative{color:#ff9a9a}
                .mta-command__table-wrap{width:100%;overflow-x:auto;margin-top:10px}.mta-command__table{width:100%;border-collapse:collapse;min-width:560px;font-size:10px}.mta-command__table th,.mta-command__table td{padding:9px 7px;border-bottom:1px solid #26384b;text-align:left;white-space:nowrap}.mta-command__table th{color:#8fa5bb;font-weight:800}.mta-command__table td{color:#d8e4ef}.mta-command__table .positive{color:#8ce5b7}.mta-command__table .negative{color:#ff9a9a}
                .mta-command__lower{display:grid;grid-template-columns:1.15fr 1fr;gap:10px;margin-top:11px}.mta-command__panel{padding:13px;border:1px solid #293a4e;border-radius:11px;background:#0c1724}.mta-command__panel h3{margin:0 0 9px;font-size:12px;color:#e9f1fa}.mta-command__guard{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.mta-command__guard-item{padding:9px;border-radius:8px;background:#132235;color:#b9c8d8;font-size:10px;line-height:1.45}.mta-command__guard-item strong{display:block;color:#9deac1;font-size:11px;margin-bottom:3px}.mta-command__message{margin:9px 0 0;color:#9eafc2;font-size:10px;line-height:1.5;overflow-wrap:anywhere}
                @media(max-width:900px){.mta-command__metrics{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:600px){.mta-command{padding:12px}.mta-command__metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.mta-command__lower{grid-template-columns:1fr}.mta-command__guard{grid-template-columns:1fr 1fr}}
            `}</style>
            <div className="mta-command__head">
                <div>
                    <span className="mta-command__eyebrow">MRTRADEASSASSIN · OPERATIONS</span>
                    <h2 id="mta-command-title">ASSASSIN COMMAND CENTER</h2>
                    <p className="mta-command__sub">A live overview of your connected Deriv account, bot activity, and recorded demo performance. Figures are based on locally recorded Assassin Super Bots activity for the selected account.</p>
                </div>
                <div className="mta-command__status">
                    <span className={`mta-command__pill ${connected ? 'mta-command__pill--good' : 'mta-command__pill--warn'}`}>{connected ? 'DERIV CONNECTED' : 'NOT CONNECTED'}</span>
                    <span className={`mta-command__pill ${demo ? 'mta-command__pill--good' : 'mta-command__pill--warn'}`}>{demo ? 'DEMO ACCOUNT' : isAuthorized ? 'LIVE ACCOUNT · EXECUTION BLOCKED' : 'DEMO-ONLY EXECUTION'}</span>
                </div>
            </div>
            <div className="mta-command__metrics">
                <div className="mta-command__metric"><span>ACCOUNT BALANCE</span><strong>{isAuthorized ? balanceLabel : 'Sign in to view'}</strong></div>
                <div className="mta-command__metric"><span>ACTIVE BOTS</span><strong>{activeBots} / 4</strong></div>
                <div className="mta-command__metric"><span>OPEN CONTRACTS</span><strong>{open}</strong></div>
                <div className="mta-command__metric"><span>RECORDED WINS</span><strong className="positive">{number(wins)}</strong></div>
                <div className="mta-command__metric"><span>RECORDED LOSSES</span><strong className="negative">{number(losses)}</strong></div>
                <div className="mta-command__metric"><span>SETTLED NET P/L</span><strong className={pnl >= 0 ? 'positive' : 'negative'}>{money(pnl, currency)}</strong></div>
            </div>
            <div className="mta-command__lower">
                <div className="mta-command__panel">
                    <h3>PERFORMANCE INTELLIGENCE</h3>
                    <div className="mta-command__guard">
                        <div className="mta-command__guard-item"><strong>{settled.length} settled</strong>Recorded contracts for this account</div>
                        <div className="mta-command__guard-item"><strong>{winRate.toFixed(1)}% win rate</strong>Wins divided by settled wins and losses</div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                        <span className="mta-command__message">Account-scoped recorded history · {accountTrades.length} records</span>
                        <button type="button" onClick={exportJournal} disabled={!accountTrades.length} style={{ border: '1px solid #536a82', borderRadius: 8, padding: '8px 10px', background: '#17283b', color: '#dce9f6', fontSize: 10, fontWeight: 800, cursor: accountTrades.length ? 'pointer' : 'not-allowed' }}>EXPORT TRADE JOURNAL CSV</button>
                    </div>
                    <div className="mta-command__table-wrap">
                        <table className="mta-command__table">
                            <thead><tr><th>BOT</th><th>SETTLED</th><th>W/L</th><th>WIN RATE</th><th>NET P/L</th><th>AVG / TRADE</th><th>WORST LOSS STREAK</th><th>ASSESSMENT</th></tr></thead>
                            <tbody>{botPerformance.map(item => <tr key={item.botId}><td>{item.botId.toUpperCase()}</td><td>{item.trades}</td><td>{item.wins}/{item.losses}</td><td>{item.winRate.toFixed(1)}%</td><td className={item.netProfit >= 0 ? 'positive' : 'negative'}>{money(item.netProfit, currency)}</td><td>{money(item.averageProfit, currency)}</td><td>{item.worstLossStreak}</td><td>{item.sampleReady ? 'SAMPLE READY' : 'INSUFFICIENT SAMPLE'}</td></tr>)}</tbody>
                        </table>
                    </div>
                    <p className="mta-command__message">Descriptive history only, not a prediction or ranking. Sample-ready requires at least 10 settled outcomes; open contracts are excluded.</p>
                    <h3 style={{ marginTop: 16 }}>RECENT TRADE ACTIVITY</h3>
                    <div className="mta-command__table-wrap">
                        <table className="mta-command__table">
                            <thead><tr><th>TIME</th><th>BOT</th><th>MARKET</th><th>CONTRACT</th><th>RESULT</th><th>P/L</th></tr></thead>
                            <tbody>{recentTrades.map(trade => <tr key={trade.id}><td>{new Date(trade.purchasedAt).toLocaleString()}</td><td>{trade.botId}</td><td>{trade.market}</td><td>{trade.contractType}</td><td>{trade.status}</td><td className={Number(trade.profit || 0) >= 0 ? 'positive' : 'negative'}>{trade.profit === undefined ? '—' : money(trade.profit, currency)}</td></tr>)}</tbody>
                        </table>
                        {!recentTrades.length && <p className="mta-command__message">No recorded trades for this account yet.</p>}
                    </div>
                    <p className="mta-command__message">This is recorded bot history, not an independently verified account statement. Unresolved contracts are excluded from net P/L and win rate. CSV export contains locally recorded Assassin Super Bots activity only.</p>
                </div>
                <div className="mta-command__panel">
                    <h3>RISK GUARDIAN · CURRENT ENGINE GUARDRAILS</h3>
                    <div className="mta-command__guard">
                        <div className="mta-command__guard-item"><strong>Demo-only purchases</strong>Real-money accounts are blocked by the bot engine.</div>
                        <div className="mta-command__guard-item"><strong>Loss-streak pause</strong>A bot pauses after three consecutive settled losses.</div>
                        <div className="mta-command__guard-item"><strong>Exposure cap</strong>Maximum four simultaneous open bot contracts.</div>
                        <div className="mta-command__guard-item"><strong>Per-bot cap</strong>One to three open contracts per bot, based on its configuration.</div>
                        <div className="mta-command__guard-item"><strong>Daily loss limit</strong>{money(snapshot.riskSettings.maxDailyLoss, currency)} maximum settled daily loss.</div>
                        <div className="mta-command__guard-item"><strong>Maximum stake</strong>{money(snapshot.riskSettings.maxStake, currency)} per contract.</div>
                    </div>
                    <div className="mta-command__guard">
                        <label className="mta-command__guard-item">Daily loss limit ({currency})<input aria-label="Daily loss limit" type="number" min="1" max="1000" step="0.5" value={snapshot.riskSettings.maxDailyLoss} onChange={event => engine.updateRiskSettings({ maxDailyLoss: Number(event.target.value), maxStake: snapshot.riskSettings.maxStake })} /></label>
                        <label className="mta-command__guard-item">Maximum stake ({currency})<input aria-label="Maximum stake per contract" type="number" min="0.35" max="100" step="0.05" value={snapshot.riskSettings.maxStake} onChange={event => engine.updateRiskSettings({ maxDailyLoss: snapshot.riskSettings.maxDailyLoss, maxStake: Number(event.target.value) })} /></label>
                    </div>
                    <p className="mta-command__message">Today's settled bot P/L: {money(dailyPnl, currency)}. Reaching the configured loss limit stops all bots. The existing emergency-stop control remains available in Assassin Super Bots. Limits use locally recorded settlements on this browser and are not a broker-side guarantee.</p>
                </div>
            </div>
        </section>
    );
}
