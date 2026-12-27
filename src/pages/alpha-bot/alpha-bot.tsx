import React, { useMemo, useState } from 'react';
import './alpha-bot.scss';

type RiskSettings = {
    stopLoss: string;
    targetProfit: string;
    maxStake: string;
    maxExposure: string;
};

type ReadinessItem = {
    title: string;
    detail: string;
    state: 'ready' | 'pending' | 'blocked';
};

const INITIAL_RISK: RiskSettings = {
    stopLoss: '10',
    targetProfit: '10',
    maxStake: '2',
    maxExposure: '10',
};

const READINESS: ReadinessItem[] = [
    { title: 'Deriv demo authorization', detail: 'Account identity and demo status must be verified by the server.', state: 'pending' },
    { title: 'Validated prediction provider', detail: 'Only approved, calibrated models may supply trade candidates.', state: 'pending' },
    { title: 'Proposal and payout verification', detail: 'Fresh contract terms and positive expected value are required.', state: 'pending' },
    { title: 'Independent risk authorization', detail: 'Hard loss, profit, stake and combined-exposure limits must be enforced server-side.', state: 'pending' },
    { title: 'Idempotent execution and reconciliation', detail: 'Ambiguous purchase outcomes must be reconciled before any retry.', state: 'pending' },
];

const formatAmount = (value: string) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const AlphaBot = () => {
    const [risk, setRisk] = useState<RiskSettings>(INITIAL_RISK);
    const [activeSection, setActiveSection] = useState('overview');
    const [noticePreferences, setNoticePreferences] = useState({
        voice: true,
        tradeOpened: true,
        tradeSettled: true,
        riskWarnings: true,
        strategyChanges: false,
    });

    const riskErrors = useMemo(() => {
        const errors: string[] = [];
        const stopLoss = formatAmount(risk.stopLoss);
        const targetProfit = formatAmount(risk.targetProfit);
        const maxStake = formatAmount(risk.maxStake);
        const maxExposure = formatAmount(risk.maxExposure);
        if (!stopLoss) errors.push('Enter a stop-loss amount greater than zero.');
        if (!targetProfit) errors.push('Enter a target-profit amount greater than zero.');
        if (!maxStake) errors.push('Enter a maximum stake greater than zero.');
        if (!maxExposure) errors.push('Enter a maximum combined exposure greater than zero.');
        if (maxStake && maxExposure && maxStake > maxExposure) errors.push('Maximum stake cannot exceed maximum combined exposure.');
        return errors;
    }, [risk]);

    const updateRisk = (key: keyof RiskSettings, value: string) => {
        if (/^\d*(\.\d{0,2})?$/.test(value)) setRisk(current => ({ ...current, [key]: value }));
    };

    const sections = [
        { id: 'overview', label: 'Overview' },
        { id: 'intelligence', label: 'AI intelligence' },
        { id: 'risk', label: 'Risk controls' },
        { id: 'history', label: 'Trade history' },
        { id: 'settings', label: 'Settings' },
    ];

    return (
        <main className="alpha-bot">
            <div className="alpha-bot__ambient alpha-bot__ambient--one" />
            <div className="alpha-bot__ambient alpha-bot__ambient--two" />
            <div className="alpha-bot__content">
                <header className="alpha-bot__header">
                    <div className="alpha-bot__brand">
                        <div className="alpha-bot__brand-mark" aria-hidden="true"><span>α</span></div>
                        <div>
                            <div className="alpha-bot__eyebrow">MRTRADEASSASSIN / AUTONOMOUS SYSTEM</div>
                            <h1>ALPHA <span>BOT</span></h1>
                            <p>Adaptive intelligence. Disciplined execution.</p>
                        </div>
                    </div>
                    <div className="alpha-bot__header-status">
                        <span className="alpha-bot__status-dot" />
                        <span>DEMO ENVIRONMENT</span>
                        <span className="alpha-bot__status-divider" />
                        <span className="alpha-bot__lock">EXECUTION LOCKED</span>
                    </div>
                </header>

                <nav className="alpha-bot__nav" aria-label="Alpha Bot sections">
                    {sections.map(section => (
                        <button
                            key={section.id}
                            type="button"
                            className={activeSection === section.id ? 'is-active' : ''}
                            onClick={() => setActiveSection(section.id)}
                        >
                            {section.label}
                        </button>
                    ))}
                </nav>

                <section className="alpha-bot__hero">
                    <div className="alpha-bot__hero-copy">
                        <div className="alpha-bot__eyebrow"><span className="alpha-bot__pulse" /> SYSTEM CONTROL / DEMO ONLY</div>
                        <h2>Autonomous trading,<br /><span>under strict control.</span></h2>
                        <p>Alpha Bot is being integrated in guarded stages. Market analysis and trade execution remain disabled until the validated intelligence, demo authorization and independent risk services are connected.</p>
                        <div className="alpha-bot__actions">
                            <button className="alpha-bot__run" type="button" disabled title="Unavailable until all server-side readiness checks pass"><span>▶</span> RUN</button>
                            <button className="alpha-bot__stop" type="button" disabled title="No session is currently active"><span>■</span> STOP</button>
                            <span className="alpha-bot__action-note">RUN unlocks only after all safety gates pass.</span>
                        </div>
                    </div>
                    <div className="alpha-bot__hero-orbit" aria-hidden="true">
                        <div className="alpha-bot__orbit alpha-bot__orbit--outer" />
                        <div className="alpha-bot__orbit alpha-bot__orbit--inner" />
                        <div className="alpha-bot__core"><span>α</span><small>AI CORE</small></div>
                        <i className="alpha-bot__orbit-node alpha-bot__orbit-node--one" />
                        <i className="alpha-bot__orbit-node alpha-bot__orbit-node--two" />
                        <i className="alpha-bot__orbit-node alpha-bot__orbit-node--three" />
                    </div>
                </section>

                <section className="alpha-bot__metrics" aria-label="Trading statistics">
                    <article className="alpha-bot__metric"><span>SESSION P/L</span><strong>—</strong><small>No verified session data</small></article>
                    <article className="alpha-bot__metric"><span>WIN RATE</span><strong>—</strong><small>Awaiting validated settlements</small></article>
                    <article className="alpha-bot__metric"><span>TRADES</span><strong>0</strong><small>No trades recorded in this session</small></article>
                    <article className="alpha-bot__metric"><span>OPEN EXPOSURE</span><strong>0.00</strong><small>Demo account currency</small></article>
                </section>

                <section className="alpha-bot__grid">
                    <article className="alpha-bot__panel alpha-bot__panel--readiness">
                        <div className="alpha-bot__panel-heading">
                            <div><span className="alpha-bot__eyebrow">PRE-TRADE VALIDATION</span><h3>System readiness</h3></div>
                            <span className="alpha-bot__pill alpha-bot__pill--warning">NOT READY</span>
                        </div>
                        <div className="alpha-bot__readiness-list">
                            {READINESS.map((item, index) => (
                                <div className="alpha-bot__readiness-item" key={item.title}>
                                    <span className="alpha-bot__readiness-index">{String(index + 1).padStart(2, '0')}</span>
                                    <div><strong>{item.title}</strong><small>{item.detail}</small></div>
                                    <span className="alpha-bot__readiness-state">PENDING</span>
                                </div>
                            ))}
                        </div>
                        <p className="alpha-bot__panel-footnote">These are integration gates, not simulated health checks. They will change only when the corresponding service reports verified status.</p>
                    </article>

                    <article className="alpha-bot__panel alpha-bot__panel--risk">
                        <div className="alpha-bot__panel-heading">
                            <div><span className="alpha-bot__eyebrow">CAPITAL PROTECTION</span><h3>Risk parameters</h3></div>
                            <span className="alpha-bot__pill">USER CONTROLLED</span>
                        </div>
                        <div className="alpha-bot__risk-fields">
                            <label>Session stop loss <div><input inputMode="decimal" value={risk.stopLoss} onChange={event => updateRisk('stopLoss', event.target.value)} /><span>account currency</span></div></label>
                            <label>Target profit <div><input inputMode="decimal" value={risk.targetProfit} onChange={event => updateRisk('targetProfit', event.target.value)} /><span>account currency</span></div></label>
                            <label>Maximum stake / trade <div><input inputMode="decimal" value={risk.maxStake} onChange={event => updateRisk('maxStake', event.target.value)} /><span>account currency</span></div></label>
                            <label>Maximum combined exposure <div><input inputMode="decimal" value={risk.maxExposure} onChange={event => updateRisk('maxExposure', event.target.value)} /><span>account currency</span></div></label>
                        </div>
                        {riskErrors.length > 0 && <ul className="alpha-bot__risk-errors">{riskErrors.map(error => <li key={error}>{error}</li>)}</ul>}
                        <div className="alpha-bot__risk-note"><span>◆</span> Settings are currently held in this page state only. Server-side persistence and enforcement are not yet connected.</div>
                    </article>

                    <article className="alpha-bot__panel alpha-bot__panel--markets">
                        <div className="alpha-bot__panel-heading"><div><span className="alpha-bot__eyebrow">LIVE DISCOVERY</span><h3>Market universe</h3></div><span className="alpha-bot__pill">AWAITING FEED</span></div>
                        <div className="alpha-bot__market-placeholder"><div className="alpha-bot__scan-icon">⌁</div><strong>Market feed not connected</strong><p>Eligible Deriv markets and contract availability will appear here after live discovery is integrated.</p></div>
                        <div className="alpha-bot__contract-tags"><span>RISE / FALL</span><span>EVEN / ODD</span><span>OVER / UNDER</span><span>MATCH / DIFFER</span></div>
                    </article>

                    <article className="alpha-bot__panel alpha-bot__panel--intelligence">
                        <div className="alpha-bot__panel-heading"><div><span className="alpha-bot__eyebrow">MODEL CONSENSUS</span><h3>Intelligence ensemble</h3></div><span className="alpha-bot__pill">NO SIGNAL</span></div>
                        <div className="alpha-bot__ensemble">
                            {['Statistical models', 'Machine learning', 'Technical strategies', 'Regime detection'].map((item, index) => <div key={item}><span className="alpha-bot__ensemble-icon">{['∑', '◇', '⌁', '◉'][index]}</span><span>{item}</span><b>OFFLINE</b></div>)}
                        </div>
                        <p className="alpha-bot__panel-footnote">No confidence score or trade recommendation is fabricated while the approved prediction provider is unavailable.</p>
                    </article>

                    <article className="alpha-bot__panel alpha-bot__panel--notifications">
                        <div className="alpha-bot__panel-heading"><div><span className="alpha-bot__eyebrow">ALERT PREFERENCES</span><h3>Notifications</h3></div></div>
                        <div className="alpha-bot__toggle-list">
                            {([
                                ['voice', 'Voice announcements'],
                                ['tradeOpened', 'Trade opened'],
                                ['tradeSettled', 'Trade settled'],
                                ['riskWarnings', 'Risk warnings'],
                                ['strategyChanges', 'Strategy changes'],
                            ] as [keyof typeof noticePreferences, string][]).map(([key, label]) => (
                                <label key={key}><span>{label}</span><input type="checkbox" checked={noticePreferences[key]} onChange={event => setNoticePreferences(current => ({ ...current, [key]: event.target.checked }))} /><i /></label>
                            ))}
                        </div>
                        <p className="alpha-bot__panel-footnote">Preferences are local UI state until notification services and user settings storage are integrated. Critical safety events will always remain visible.</p>
                    </article>

                    <article className="alpha-bot__panel alpha-bot__panel--history">
                        <div className="alpha-bot__panel-heading"><div><span className="alpha-bot__eyebrow">AUDIT LEDGER</span><h3>Recent activity</h3></div><span className="alpha-bot__pill">0 RECORDS</span></div>
                        <div className="alpha-bot__empty-history"><span>⌗</span><strong>No activity recorded</strong><p>Predictions, rejections, executions and settlements will be recorded here after the event ledger is connected.</p></div>
                    </article>
                </section>

                <footer className="alpha-bot__footer">
                    <span><i /> DEMO-ONLY BUILD</span>
                    <span>ALPHA BOT / FOUNDATION PHASE</span>
                    <span>NO PURCHASE REQUESTS ENABLED</span>
                </footer>
            </div>
        </main>
    );
};

export default AlphaBot;
