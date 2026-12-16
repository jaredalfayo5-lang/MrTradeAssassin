import React from 'react';

const MARKETS = [
    'Volatility 10', 'Volatility 10 (1s)', 'Volatility 15 (1s)', 'Volatility 25',
    'Volatility 25 (1s)', 'Volatility 30 (1s)', 'Volatility 50', 'Volatility 50 (1s)',
    'Volatility 75', 'Volatility 75 (1s)', 'Volatility 90 (1s)', 'Volatility 100',
    'Volatility 100 (1s)',
];

const BOT_DEFS = [
    { id: 'over-under', name: 'ASSASSIN OVER / UNDER', short: 'OVER / UNDER', code: '01', color: '#e5b84b', description: 'Digit contracts only. Evaluates last-digit distribution and barrier probability.', contracts: 'DIGITOVER · DIGITUNDER' },
    { id: 'even-odd', name: 'ASSASSIN EVEN / ODD', short: 'EVEN / ODD', code: '02', color: '#66d6bd', description: 'Parity contracts only. Measures digit parity, streak context and statistical deviation.', contracts: 'DIGITEVEN · DIGITODD' },
    { id: 'matches-differs', name: 'ASSASSIN MATCHES / DIFFERS', short: 'MATCHES / DIFFERS', code: '03', color: '#a78bfa', description: 'Exact-digit contracts only. Scores match probability against the quoted payout.', contracts: 'DIGITMATCH · DIGITDIFF' },
    { id: 'rise-fall', name: 'ASSASSIN RISE / FALL', short: 'RISE / FALL', code: '04', color: '#67a8ff', description: 'Directional contracts only. Confirms momentum, trend and volatility before a signal.', contracts: 'CALL · PUT' },
];

type BotState = { enabled: boolean; stake: string; minScore: string; maxTrades: string };
const initial: Record<string, BotState> = Object.fromEntries(BOT_DEFS.map(bot => [bot.id, { enabled: false, stake: '1.00', minScore: '85', maxTrades: '1' }]));

export default function AssassinSuperBots() {
    const [bots, setBots] = React.useState<Record<string, BotState>>(initial);
    const [selected, setSelected] = React.useState('over-under');
    const [marketsOpen, setMarketsOpen] = React.useState(false);
    const [masterStop, setMasterStop] = React.useState(false);
    const active = BOT_DEFS.filter(bot => bots[bot.id].enabled && !masterStop).length;
    const chosen = BOT_DEFS.find(bot => bot.id === selected) || BOT_DEFS[0];
    const update = (id: string, patch: Partial<BotState>) => setBots(current => ({ ...current, [id]: { ...current[id], ...patch } }));
    const toggle = (id: string) => { setMasterStop(false); update(id, { enabled: !bots[id].enabled }); };

    return (
        <main className="assassin-super">
            <style>{`
                .assassin-super{--gold:#e5b84b;--panel:#111827;--line:rgba(229,184,75,.2);color:#eef2f8;background:radial-gradient(ellipse at 50% -20%,rgba(229,184,75,.13),transparent 48%),#080d16;padding:clamp(14px,2.5vw,30px);min-height:82vh;font-family:Inter,system-ui,sans-serif}
                .as-wrap{max-width:1440px;margin:auto}.as-hero{display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap;padding:24px;border:1px solid var(--line);border-radius:18px;background:linear-gradient(115deg,rgba(229,184,75,.12),rgba(17,24,39,.96) 48%,#101827);box-shadow:0 18px 55px #0005}
                .as-kicker{font-size:10px;letter-spacing:3px;color:var(--gold);font-weight:800}.as-title{font-size:clamp(25px,4vw,42px);font-weight:900;letter-spacing:-1.4px;margin:7px 0}.as-sub{color:#9ca9bb;font-size:13px;max-width:650px;line-height:1.6}
                .as-brand{display:flex;align-items:center;gap:12px}.as-mark{width:54px;height:54px;border-radius:16px;display:grid;place-items:center;background:linear-gradient(145deg,#f6d77b,#a9771d);color:#111;font-weight:1000;font-size:21px;box-shadow:0 7px 25px #e5b84b44}
                .as-master{border:1px solid #8b3030;background:#321b22;color:#ffb4b4;border-radius:10px;padding:11px 15px;font-weight:800;cursor:pointer}.as-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:18px 0}.as-stat,.as-card,.as-detail{border:1px solid #263246;background:linear-gradient(160deg,#131d2c,#0d1420);border-radius:15px;padding:16px}.as-stat span{display:block;color:#8391a5;font-size:11px}.as-stat strong{display:block;font-size:24px;margin-top:7px}.as-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.as-card{position:relative;overflow:hidden;cursor:pointer;transition:.18s;border-color:#273348}.as-card.active{border-color:var(--bot-color);box-shadow:0 0 0 1px color-mix(in srgb,var(--bot-color) 30%,transparent),0 12px 32px #0004}.as-card:before{content:'';position:absolute;inset:0 auto 0 0;width:3px;background:var(--bot-color)}.as-card-top{display:flex;justify-content:space-between;align-items:center;gap:10px}.as-code{font-size:11px;color:var(--bot-color);letter-spacing:2px;font-weight:900}.as-state{font-size:10px;border-radius:20px;padding:5px 9px;background:#263246;color:#aebbd0}.as-state.on{background:#153c34;color:#75e0c1}.as-card h3{font-size:15px;letter-spacing:.5px;margin:15px 0 8px}.as-card p{color:#9ca9bb;font-size:12px;line-height:1.55;min-height:38px;margin:0}.as-contract{font-size:10px;color:var(--bot-color);font-weight:800;letter-spacing:1px;margin-top:14px}.as-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:17px}.as-run{border:0;border-radius:9px;padding:10px 17px;background:linear-gradient(135deg,#f2d27a,#c18b29);color:#17130a;font-weight:900;cursor:pointer}.as-run.stop{background:#3a2027;color:#ffb5b5;border:1px solid #713743}.as-detail{margin-top:16px}.as-detail-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.as-detail h3{margin:0;font-size:16px}.as-fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:18px}.as-fields label{display:block;color:#8492a6;font-size:11px}.as-fields input{display:block;width:100%;box-sizing:border-box;margin-top:7px;border:1px solid #34445a;border-radius:8px;background:#0a111c;color:#fff;padding:10px}.as-markets{margin-top:16px;border:1px solid #263246;border-radius:13px;overflow:hidden}.as-market-toggle{width:100%;display:flex;justify-content:space-between;background:#111b2a;color:#dce5f2;border:0;padding:14px;text-align:left;font-weight:800;cursor:pointer}.as-market-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:12px}.as-market{font-size:11px;padding:9px;border:1px solid #2a374a;border-radius:8px;color:#b9c5d6}.as-note{margin-top:16px;border:1px solid #665126;background:#2b2415;color:#e8d39a;border-radius:12px;padding:13px;font-size:11px;line-height:1.6}.as-history{margin-top:16px}.as-empty{color:#8492a6;text-align:center;padding:25px;border:1px dashed #34445a;border-radius:10px;font-size:12px}
                @media(max-width:760px){.as-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.as-grid{grid-template-columns:1fr}.as-fields{grid-template-columns:1fr}.as-market-list{grid-template-columns:repeat(2,minmax(0,1fr))}.as-hero{padding:18px}.as-master{width:100%}}
            `}</style>
            <div className="as-wrap">
                <header className="as-hero">
                    <div className="as-brand"><div className="as-mark">MA</div><div><div className="as-kicker">MRTRADEASSASSIN · AUTONOMOUS TRADING SUITE</div><h1 className="as-title">ASSASSIN SUPER BOTS</h1><div className="as-sub">Four specialist trading systems. One command centre. Each bot is restricted to its own contract family and designed to scan the Volatility markets independently.</div></div></div>
                    <button className="as-master" onClick={() => { setMasterStop(true); setBots(current => Object.fromEntries(Object.entries(current).map(([id, bot]) => [id, { ...bot, enabled: false }]))); }}>■ EMERGENCY STOP</button>
                </header>
                <section className="as-stats">
                    <div className="as-stat"><span>ACTIVE BOT SCANNERS</span><strong>{active} / 4</strong></div>
                    <div className="as-stat"><span>MARKETS IN SCOPE</span><strong>13</strong></div>
                    <div className="as-stat"><span>CONFIRMED WINS</span><strong>0</strong></div>
                    <div className="as-stat"><span>CONFIRMED LOSSES</span><strong>0</strong></div>
                </section>
                <section className="as-grid">
                    {BOT_DEFS.map(bot => <article key={bot.id} className={`as-card ${selected === bot.id ? 'active' : ''}`} style={{ '--bot-color': bot.color } as React.CSSProperties & { '--bot-color': string }} onClick={() => setSelected(bot.id)}>
                        <div className="as-card-top"><span className="as-code">SYSTEM {bot.code}</span><span className={`as-state ${bots[bot.id].enabled && !masterStop ? 'on' : ''}`}>{bots[bot.id].enabled && !masterStop ? 'SCANNER ARMED' : 'STANDBY'}</span></div>
                        <h3>{bot.name}</h3><p>{bot.description}</p><div className="as-contract">{bot.contracts}</div>
                        <div className="as-actions"><span style={{ color: '#8492a6', fontSize: 11 }}>Wins 0 · Losses 0 · P/L $0.00</span><button className={`as-run ${bots[bot.id].enabled ? 'stop' : ''}`} onClick={event => { event.stopPropagation(); toggle(bot.id); }}>{bots[bot.id].enabled ? 'STOP SCANNER' : 'ARM SCANNER'}</button></div>
                    </article>)}
                </section>
                <section className="as-detail">
                    <div className="as-detail-head"><div><div className="as-kicker">BOT CONFIGURATION</div><h3 style={{ marginTop: 5 }}>{chosen.name}</h3></div><span className="as-state">DEMO-FIRST · NO MARTINGALE</span></div>
                    <div className="as-fields">
                        <label>Stake per trade (USD)<input value={bots[selected].stake} inputMode="decimal" onChange={e => update(selected, { stake: e.target.value })} /></label>
                        <label>Minimum signal score<input value={bots[selected].minScore} inputMode="numeric" onChange={e => update(selected, { minScore: e.target.value })} /></label>
                        <label>Max concurrent trades<input value={bots[selected].maxTrades} inputMode="numeric" onChange={e => update(selected, { maxTrades: e.target.value })} /></label>
                    </div>
                    <div className="as-markets"><button className="as-market-toggle" onClick={() => setMarketsOpen(!marketsOpen)}>13 VOLATILITY MARKETS <span>{marketsOpen ? '−' : '+'}</span></button>{marketsOpen && <div className="as-market-list">{MARKETS.map(market => <div className="as-market" key={market}>{market}</div>)}</div>}</div>
                    <div className="as-note"><strong>Execution safety:</strong> This interface is the new bot control centre. The Deriv live tick/proposal/purchase/contract-settlement engine is not connected to these controls yet. Arming a scanner here does not place trades. No demo or real-money orders are sent, and win/loss totals remain zero until confirmed settlement records are integrated. Do not treat the displayed 85 score threshold as a proven win probability.</div>
                </section>
                <section className="as-detail as-history"><div className="as-detail-head"><h3>TRADE HISTORY</h3><span className="as-state">SETTLEMENT-VERIFIED ONLY</span></div><div className="as-empty">No settled trades recorded yet. Trade history will appear here after the Deriv execution and settlement service is connected.</div></section>
            </div>
        </main>
    );
}
