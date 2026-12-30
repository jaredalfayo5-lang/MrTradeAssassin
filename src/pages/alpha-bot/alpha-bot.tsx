import { useCallback, useEffect, useState } from 'react';
import { useApiBase } from '@/hooks/useApiBase';
import { isConfirmedDemoAccount } from '@/utils/account-helpers';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { getAlphaBotSessionStatus, heartbeatAlphaBotServerSession, startAlphaBotServerSession, stopAlphaBotServerSession, type AlphaBotServerSession } from '@/services/alpha-bot-session-client';
import { reconcileAlphaBotDemoTrade } from '@/services/alpha-bot-execution-client';
import { processAlphaBotRecommendations, type AlphaBotOrchestrationResult } from '@/services/alpha-bot-orchestrator';
import { loadValidatedSuperAIModels } from '@/services/super-ai-engine';
import { EMPTY_ALPHA_BOT_MARKET_SNAPSHOT, getAlphaBotMarketSnapshot, subscribeAlphaBotMarketSnapshot } from '@/services/alpha-bot-market-state';
import { DEFAULT_ALPHA_RISK_SETTINGS, validateAlphaRiskSettings, type AlphaRiskSettings } from './alpha-bot-domain';
import AlphaBotIndicatorPanel from './alpha-bot-indicator-panel';
import type { TechnicalIndicatorSignal } from '@/services/technical-indicator-signal-provider';
import './alpha-bot.scss';

type ReadinessItem = {
    title: string;
    detail: string;
    state: 'ready' | 'pending' | 'blocked';
};


const READINESS: ReadinessItem[] = [
    { title: 'Deriv demo authorization', detail: 'Account identity and demo status must be verified by the server.', state: 'pending' },
    { title: 'Server-validated technical indicators', detail: 'Fresh Deriv tick history and signed indicator authorization are required.', state: 'pending' },
    { title: 'One-tick proposal verification', detail: 'Fresh Deriv quote, payout, expiry and stored price ceiling must pass.', state: 'pending' },
    { title: 'Independent risk authorization', detail: 'Hard loss, profit, stake and combined-exposure limits must be enforced server-side.', state: 'pending' },
    { title: 'Idempotent execution and reconciliation', detail: 'Ambiguous purchase outcomes must be reconciled before any retry.', state: 'pending' },
];

const formatMoney = (value: number, currency: string) =>
    Number.isFinite(value) ? `${currency} ${value.toFixed(2)}` : 'Unavailable';

type AlphaBotProps = { onOpenMarketScanner?: () => void };

type RegistryState = 'checking' | 'ready' | 'empty' | 'unavailable';

const AlphaBot = ({ onOpenMarketScanner }: AlphaBotProps) => {
    const [risk, setRisk] = useState<AlphaRiskSettings>(DEFAULT_ALPHA_RISK_SETTINGS);
    const [activeSection, setActiveSection] = useState('overview');
    const [registryState, setRegistryState] = useState<RegistryState>('checking');
    const [approvedModelCount, setApprovedModelCount] = useState(0);
    const [marketSnapshot, setMarketSnapshot] = useState(getAlphaBotMarketSnapshot() || EMPTY_ALPHA_BOT_MARKET_SNAPSHOT);
    const [marketClock, setMarketClock] = useState(Date.now());
    const [indicatorSignals, setIndicatorSignals] = useState<TechnicalIndicatorSignal[]>([]);
    const handleIndicatorSignalsChange = useCallback((signals: TechnicalIndicatorSignal[]) => {
        setIndicatorSignals(signals);
    }, []);
    const [opportunityEvaluations, setOpportunityEvaluations] = useState<AlphaBotOpportunityEvaluation[]>([]);
    const [proposalEvaluations, setProposalEvaluations] = useState<AlphaBotProposalEvaluation[]>([]);
    const [riskDecisions, setRiskDecisions] = useState<AlphaBotRiskDecision[]>([]);
    const [evaluationStatus, setEvaluationStatus] = useState<'idle' | 'checking' | 'ready' | 'unavailable'>('idle');
    const [serverSession, setServerSession] = useState<AlphaBotServerSession | null>(null);
    const [serverStatus, setServerStatus] = useState<'checking' | 'verified' | 'unavailable' | 'not_connected' | 'blocked'>('checking');
    const [stopBusy, setStopBusy] = useState(false);
    const [startBusy, setStartBusy] = useState(false);
    const [stopNotice, setStopNotice] = useState('');
    const { authData, isAuthorized, activeLoginid } = useApiBase();
    const isDemoAccount = isAuthorized && isConfirmedDemoAccount(authData);

    useEffect(() => subscribeAlphaBotMarketSnapshot(setMarketSnapshot), []);

    // Re-evaluate recommendation freshness even when the scanner is temporarily quiet.
    useEffect(() => {
        const timer = window.setInterval(() => setMarketClock(Date.now()), 5000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        let mounted = true;
        let refreshing = false;
        const refreshSession = async () => {
            if (!isAuthorized) {
                if (mounted) {
                    setServerStatus('not_connected');
                    setServerSession(null);
                }
                return;
            }
            if (!isDemoAccount) {
                if (mounted) {
                    setServerStatus('blocked');
                    setServerSession(null);
                }
                return;
            }
            const accessToken = OAuthTokenExchangeService.getAccessToken();
            if (!accessToken || !activeLoginid) {
                if (mounted) {
                    setServerStatus('unavailable');
                    setServerSession(null);
                }
                return;
            }
            if (refreshing) return;
            refreshing = true;
            try {
                let session = await getAlphaBotSessionStatus(accessToken, activeLoginid);
                // Rehydrate the durable ledger after reload/device reconnect. Process at most
                // five rows sequentially per 15-second pass; reconciliation never submits buys.
                if (session) {
                    const outstanding = session.outstandingTrades ?? [];
                    for (const trade of outstanding.slice(0, 5)) {
                        if (!mounted) return;
                        try {
                            await reconcileAlphaBotDemoTrade({
                                accessToken,
                                accountId: activeLoginid,
                                tradeId: trade.tradeId,
                            });
                        } catch {
                            // Keep unresolved ledger rows visible to the next recovery pass.
                        }
                    }
                }
                if (session?.state === 'running') {
                    const heartbeatAccepted = await heartbeatAlphaBotServerSession(accessToken, activeLoginid, session.id);
                    if (!heartbeatAccepted) session = await getAlphaBotSessionStatus(accessToken, activeLoginid);
                }
                if (session?.state === 'stopping') {
                    const stopResult = await stopAlphaBotServerSession(accessToken, activeLoginid, session);
                    if (stopResult.stopConfirmed) {
                        session = { ...session, state: 'stopped', stopped_at: new Date().toISOString() };
                    }
                }
                if (!mounted) return;
                setServerSession(session);
                setServerStatus('verified');
            } catch {
                if (!mounted) return;
                setServerStatus('unavailable');
                setServerSession(null);
            } finally {
                refreshing = false;
            }
        };
        void refreshSession();
        const timer = window.setInterval(() => { void refreshSession(); }, 15000);
        return () => {
            mounted = false;
            window.clearInterval(timer);
        };
    }, [isAuthorized, isDemoAccount, activeLoginid]);

    // Autonomous indicator execution: server-recomputed signals, atomic demo
    // reservations and one guarded purchase attempt at most per pass.
    useEffect(() => {
        let mounted = true;
        let evaluating = false;
        const evaluate = async () => {
            if (!isAuthorized || !isDemoAccount || !activeLoginid) {
                if (mounted) { setExecutionResults([]); setEvaluationStatus('idle'); }
                return;
            }
            if (evaluating) return;
            const accessToken = OAuthTokenExchangeService.getAccessToken();
            if (!accessToken) { if (mounted) setEvaluationStatus('unavailable'); return; }
            evaluating = true;
            if (mounted) setEvaluationStatus('checking');
            try {
                const session = await getAlphaBotSessionStatus(accessToken, activeLoginid);
                if (!mounted) return;
                if (!session || session.environment !== 'demo' || session.state !== 'running') {
                    setExecutionResults([]); setEvaluationStatus('idle'); return;
                }
                const snapshot = getAlphaBotMarketSnapshot() || EMPTY_ALPHA_BOT_MARKET_SNAPSHOT;
                const now = Date.now();
                const freshRecommendations = snapshot.recommendations.filter(item =>
                    Number.isFinite(item.generatedAt) && item.generatedAt <= now + 5_000 &&
                    now - item.generatedAt <= 15_000
                );
                const results = await processAlphaBotRecommendations({
                    accessToken, accountId: activeLoginid, session,
                    recommendations: freshRecommendations, now,
                });
                if (!mounted) return;
                setExecutionResults(results);
                setEvaluationStatus('ready');
            } catch {
                if (mounted) {
                    setExecutionResults([{ symbol: '—', family: 'rise-fall', status: 'failed',
                        reason: 'Indicator execution pass failed safely. No purchase retry was attempted.' }]);
                    setEvaluationStatus('unavailable');
                }
            } finally { evaluating = false; }
        };
        void evaluate();
        const timer = window.setInterval(() => { void evaluate(); }, 15000);
        return () => { mounted = false; window.clearInterval(timer); };
    }, [isAuthorized, isDemoAccount, activeLoginid]);

    useEffect(() => {
        let mounted = true;
        let evaluating = false;
        const evaluate = async () => {
            if (!isAuthorized || !isDemoAccount || !activeLoginid || registryState !== 'ready') {
                if (mounted) {
                    setOpportunityEvaluations([]);
                    setProposalEvaluations([]);
                    setRiskDecisions([]);
                    setEvaluationStatus('idle');
                }
                return;
            }
            if (evaluating) return;
            const accessToken = OAuthTokenExchangeService.getAccessToken();
            if (!accessToken) {
                if (mounted) {
                    setOpportunityEvaluations([]);
                    setProposalEvaluations([]);
                    setRiskDecisions([]);
                    setEvaluationStatus('unavailable');
                }
                return;
            }
            evaluating = true;
            if (mounted) setEvaluationStatus('checking');
            try {
                const session = await getAlphaBotSessionStatus(accessToken, activeLoginid);
                if (!mounted) return;
                if (!session || session.environment !== 'demo' || session.state !== 'running') {
                    setOpportunityEvaluations([]);
                    setProposalEvaluations([]);
                    setRiskDecisions([]);
                    setEvaluationStatus('idle');
                    return;
                }
                const snapshot = getAlphaBotMarketSnapshot() || EMPTY_ALPHA_BOT_MARKET_SNAPSHOT;
                const now = Date.now();
                const freshRecommendations = snapshot.recommendations.filter(item =>
                    Number.isFinite(item.generatedAt) && item.generatedAt <= now + 5_000 && now - item.generatedAt <= 15_000
                );
                const evaluations = await evaluateAlphaBotOpportunities({
                    accessToken,
                    accountId: activeLoginid,
                    session,
                    recommendations: freshRecommendations,
                    now,
                });
                if (!mounted) return;
                setOpportunityEvaluations(evaluations);
                const proposals = await evaluateAlphaBotProposals({
                    accessToken,
                    accountId: activeLoginid,
                    session,
                    evaluations,
                });
                if (!mounted) return;
                setProposalEvaluations(proposals);
                const decisions = evaluateAlphaBotRisk({ session, proposals });
                if (!mounted) return;
                setRiskDecisions(decisions);
                setEvaluationStatus('ready');
            } catch {
                if (mounted) {
                    setProposalEvaluations([]);
                    setRiskDecisions([]);
                    setEvaluationStatus('unavailable');
                }
            } finally {
                evaluating = false;
            }
        };
        void evaluate();
        const timer = window.setInterval(() => { void evaluate(); }, 15000);
        return () => {
            mounted = false;
            window.clearInterval(timer);
        };
    }, [isAuthorized, isDemoAccount, activeLoginid, registryState]);

    useEffect(() => {
        let mounted = true;
        loadValidatedSuperAIModels()
            .then(count => {
                if (!mounted) return;
                setApprovedModelCount(count);
                setRegistryState(count > 0 ? 'ready' : 'empty');
            })
            .catch(() => {
                if (mounted) setRegistryState('unavailable');
            });
        return () => { mounted = false; };
    }, []);
    const [noticePreferences, setNoticePreferences] = useState({
        voice: true,
        tradeOpened: true,
        tradeSettled: true,
        riskWarnings: true,
        strategyChanges: false,
    });

    const riskErrors = validateAlphaRiskSettings(risk);
    // The shared scanner publishes timestamped observations. Never present an
    // expired recommendation as a current opportunity in Alpha Bot.
    const marketNow = marketClock;
    const freshMarketRecommendations = marketSnapshot.recommendations.filter(item =>
        Number.isFinite(item.generatedAt) &&
        marketNow - item.generatedAt >= -5_000 &&
        marketNow - item.generatedAt <= 15_000
    );
    const qualifiedMarketSetups = freshMarketRecommendations.filter(item => item.qualified === true).length;
    const hasActiveSession = !!serverSession && ['running', 'paused', 'stopping'].includes(serverSession.state);
    const settledTrades = (serverSession?.recentTrades ?? []).filter(trade => ['won', 'lost', 'sold'].includes(trade.status));
    const winRate = settledTrades.length > 0
        ? Math.round((settledTrades.filter(trade => trade.status === 'won').length / settledTrades.length) * 100)
        : null;
    const readinessItems = READINESS.map((item, index) => {
        if (index === 0) {
            const verified = serverStatus === 'verified' && isDemoAccount;
            const blocked = serverStatus === 'blocked' || (isAuthorized && !isDemoAccount);
            return {
                ...item,
                state: verified ? 'ready' as const : blocked || serverStatus === 'unavailable' ? 'blocked' as const : 'pending' as const,
                detail: verified
                    ? 'The session service verified ownership and active demo status for the selected Deriv account.'
                    : blocked
                        ? 'A real account, missing token or unavailable verification service blocks this gate.'
                        : 'Waiting for authenticated Deriv demo-account verification.'
            };
        }
        if (index === 1) {
            return {
                ...item,
                state: registryState === 'ready' ? 'ready' as const : registryState === 'empty' || registryState === 'unavailable' ? 'blocked' as const : 'pending' as const,
                detail: registryState === 'ready'
                    ? approvedModelCount + ' approved artifact(s) loaded. Market and contract eligibility is still checked separately.'
                    : registryState === 'empty'
                        ? 'The registry returned zero approved artifacts. The prediction engine must remain in HOLD.'
                        : registryState === 'unavailable'
                            ? 'The validated model registry could not be reached. No local or unapproved fallback is permitted.'
                            : 'Checking the shared validated-model registry.'
            };
        }
        return item;
    });

    const updateRisk = (key: keyof AlphaRiskSettings, value: string) => {
        if (/^\d*(\.\d{0,2})?$/.test(value)) setRisk(current => ({ ...current, [key]: value }));
    };

    const handleInitializeDemoSession = async () => {
        if (startBusy || riskErrors.length > 0) return;
        if (!isAuthorized || !isDemoAccount || serverStatus !== 'verified' || !activeLoginid) {
            setStopNotice('DEMO SESSION NOT INITIALIZED: verified Deriv demo authorization is required.');
            return;
        }
        const currency = String(authData?.currency || '').trim().toUpperCase();
        const accessToken = OAuthTokenExchangeService.getAccessToken();
        if (!accessToken || !/^[A-Z]{3,8}$/.test(currency)) {
            setStopNotice('DEMO SESSION NOT INITIALIZED: a valid Deriv access token and verified account currency are required.');
            return;
        }
        if (serverSession && ['running', 'paused', 'stopping'].includes(serverSession.state)) {
            setStopNotice('An active server session already exists. Use STOP before initializing another session.');
            return;
        }
        setStartBusy(true);
        setStopNotice('');
        try {
            const riskPayload = {
                stopLoss: Number(risk.stopLoss),
                targetProfit: Number(risk.targetProfit),
                maxStake: Number(risk.maxStake),
                maxCombinedExposure: Number(risk.maxExposure),
            };
            const started = await startAlphaBotServerSession(accessToken, activeLoginid, riskPayload, currency);
            const confirmedSession = await getAlphaBotSessionStatus(accessToken, activeLoginid);
            if (!confirmedSession || confirmedSession.id !== started.sessionId || confirmedSession.environment !== 'demo') {
                throw new Error('The server accepted the request but the new demo session could not be independently confirmed. Execution remains locked.');
            }
            setServerSession(confirmedSession);
            setServerStatus('verified');
            setStopNotice('Demo session initialized. Indicator-driven demo execution is active subject to server-side risk and quote checks.');
        } catch (error) {
            setStopNotice(error instanceof Error ? error.message : 'Demo session initialization failed. No trade was submitted.');
        } finally {
            setStartBusy(false);
        }
    };

    const handleStop = async () => {
        if (!serverSession || !['running', 'paused', 'stopping'].includes(serverSession.state)) return;
        const accessToken = OAuthTokenExchangeService.getAccessToken();
        if (!accessToken || !activeLoginid) {
            setStopNotice('STOP unavailable: authenticated Deriv demo authorization is missing.');
            return;
        }
        setStopBusy(true);
        setStopNotice('');
        try {
            const result = await stopAlphaBotServerSession(accessToken, activeLoginid, serverSession);
            setServerSession(current => current ? {
                ...current,
                state: result.stopConfirmed ? 'stopped' : 'stopping',
                stopped_at: result.stopConfirmed ? new Date().toISOString() : current.stopped_at,
            } : current);
            setStopNotice(result.note);
        } catch (error) {
            setStopNotice(error instanceof Error ? error.message : 'STOP request could not be confirmed.');
        } finally {
            setStopBusy(false);
        }
    };

    const sections = [
        { id: 'overview', label: 'Overview' },
        { id: 'markets', label: 'Markets' },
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
                        <span>{isDemoAccount && serverStatus === 'verified' ? 'DEMO ACCOUNT VERIFIED' : isAuthorized && !isDemoAccount ? 'REAL ACCOUNT BLOCKED' : 'DEMO AUTHORIZATION REQUIRED'}</span>
                        <span className="alpha-bot__status-divider" />
                        <span className="alpha-bot__lock">DEMO INDICATOR MODE</span>
                    </div>
                </header>

                <nav className="alpha-bot__nav" aria-label="Alpha Bot sections">
                    {sections.map(section => (
                        <button
                            key={section.id}
                            type="button"
                            className={activeSection === section.id ? 'is-active' : ''}
                            onClick={() => { setActiveSection(section.id); document.getElementById(section.id === 'overview' ? 'alpha-bot-overview' : 'alpha-bot-' + section.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
                        >
                            {section.label}
                        </button>
                    ))}
                </nav>

                <section className="alpha-bot__hero" id="alpha-bot-overview">
                    <div className="alpha-bot__hero-copy">
                        <div className="alpha-bot__eyebrow"><span className="alpha-bot__pulse" /> SYSTEM CONTROL / DEMO ONLY</div>
                        <h2>Autonomous trading,<br /><span>under strict control.</span></h2>
                        <p>RUN starts a server-verified demo session. Independent server-validated technical indicators drive one-tick demo proposals; model approval is not required. Demo account, session heartbeat, stop-loss, target-profit, stake, exposure, quote and reconciliation safeguards remain mandatory.</p>
                        <div className="alpha-bot__actions">
                            <button className="alpha-bot__run" type="button" onClick={() => void handleInitializeDemoSession()} disabled={startBusy || riskErrors.length > 0 || !isDemoAccount || serverStatus !== 'verified' || hasActiveSession} title="Starts a verified demo-only session with indicator-driven automated execution"><span>▶</span> {startBusy ? 'STARTING…' : hasActiveSession ? 'RUNNING' : 'RUN'}</button>
                            <button className="alpha-bot__stop" type="button" onClick={() => void handleStop()} disabled={stopBusy || !serverSession || !['running', 'paused', 'stopping'].includes(serverSession.state)} title="STOP blocks new purchases and waits for contract reconciliation"><span>■</span> {stopBusy ? 'STOPPING…' : 'STOP'}</button>
                            <span className="alpha-bot__action-note">{stopNotice || executionResults.at(-1)?.reason || (serverSession?.state === 'stopping' ? 'STOPPING · waiting for open and ambiguous contracts to reconcile.' : hasActiveSession ? 'DEMO SESSION ACTIVE · indicator proposals remain subject to server-side risk and quote validation.' : 'RUN requires a verified Deriv demo account and valid risk limits.')}</span>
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
                    <article className="alpha-bot__metric"><span>SESSION P/L</span><strong>{serverSession ? formatMoney(Number(serverSession.realized_pnl), serverSession.currency) : '—'}</strong><small>{serverSession ? 'Verified server-side session result' : serverStatus === 'verified' ? 'No active session' : 'Awaiting verified session data'}</small></article>
                    <article className="alpha-bot__metric"><span>WIN RATE</span><strong>{winRate === null ? '—' : winRate + '%'}</strong><small>{settledTrades.length > 0 ? settledTrades.length + ' settled ledger trades' : 'Awaiting verified settlements'}</small></article>
                    <article className="alpha-bot__metric"><span>SESSION STATE</span><strong>{serverSession?.state?.toUpperCase() || '—'}</strong><small>{serverSession ? 'Server-confirmed demo session' : 'No active session'}</small></article>
                    <article className="alpha-bot__metric"><span>OPEN EXPOSURE</span><strong>{serverSession ? formatMoney(Number(serverSession.open_exposure), serverSession.currency) : '—'}</strong><small>{serverSession ? 'Includes reserved and open stake' : 'No verified account exposure data'}</small></article>
                </section>

                <section className="alpha-bot__grid">
                    <article className="alpha-bot__panel alpha-bot__panel--readiness">
                        <div className="alpha-bot__panel-heading">
                            <div><span className="alpha-bot__eyebrow">PRE-TRADE VALIDATION</span><h3>System readiness</h3></div>
                            <span className="alpha-bot__pill alpha-bot__pill--warning">NOT READY</span>
                        </div>
                        <div className="alpha-bot__readiness-list">
                            {readinessItems.map((item, index) => (
                                <div className="alpha-bot__readiness-item" key={item.title}>
                                    <span className="alpha-bot__readiness-index">{String(index + 1).padStart(2, '0')}</span>
                                    <div><strong>{item.title}</strong><small>{item.detail}</small></div>
                                    <span className={"alpha-bot__readiness-state alpha-bot__readiness-state--" + item.state}>{item.state.toUpperCase()}</span>
                                </div>
                            ))}
                        </div>
                        <p className="alpha-bot__panel-footnote">These are integration gates, not simulated health checks. The demo-account gate now uses the server-verified Deriv session service; all remaining gates must pass before RUN can be enabled.</p>
                    </article>

                    <article className="alpha-bot__panel alpha-bot__panel--risk" id="alpha-bot-risk">
                        <div className="alpha-bot__panel-heading">
                            <div><span className="alpha-bot__eyebrow">CAPITAL PROTECTION</span><h3>Risk parameters</h3></div>
                            <span className="alpha-bot__pill">USER CONTROLLED</span>
                        </div>
                        <div className="alpha-bot__risk-fields">
                            <label>Session stop loss <div><input inputMode="decimal" value={risk.stopLoss} onChange={event => updateRisk('stopLoss', event.target.value)} disabled={hasActiveSession} /><span>account currency</span></div></label>
                            <label>Target profit <div><input inputMode="decimal" value={risk.targetProfit} onChange={event => updateRisk('targetProfit', event.target.value)} disabled={hasActiveSession} /><span>account currency</span></div></label>
                            <label>Maximum stake / trade <div><input inputMode="decimal" value={risk.maxStake} onChange={event => updateRisk('maxStake', event.target.value)} disabled={hasActiveSession} /><span>account currency</span></div></label>
                            <label>Maximum combined exposure <div><input inputMode="decimal" value={risk.maxExposure} onChange={event => updateRisk('maxExposure', event.target.value)} disabled={hasActiveSession} /><span>account currency</span></div></label>
                        </div>
                        {riskErrors.length > 0 && <ul className="alpha-bot__risk-errors">{riskErrors.map(error => <li key={error}>{error}</li>)}</ul>}
                        <div className="alpha-bot__risk-note"><span>◆</span> Risk limits are sent to the server when you initialize a verified demo session. They are enforced at session creation; trade execution remains locked. Inputs are locked while a session is active—STOP and confirm reconciliation before changing limits.</div>
                    </article>

                    <article className="alpha-bot__panel alpha-bot__panel--markets" id="alpha-bot-markets">
                        <div className="alpha-bot__panel-heading"><div><span className="alpha-bot__eyebrow">SHARED DERIV INTELLIGENCE</span><h3>Market universe</h3></div><span className="alpha-bot__pill">SCANNER INTEGRATED</span></div>
                        <div className="alpha-bot__market-summary">
                            <div><span>LIVE STATUS</span><strong className={marketSnapshot.isScanning ? 'is-live' : ''}>{marketSnapshot.isStarting ? 'CONNECTING' : marketSnapshot.isScanning ? 'SCANNING' : 'WAITING'}</strong></div>
                            <div><span>MARKETS</span><strong>{marketSnapshot.diagnostics.subscribedMarkets}/{marketSnapshot.diagnostics.discoveredMarkets}</strong></div>
                            <div><span>LIVE TICKS</span><strong>{marketSnapshot.diagnostics.liveTicks.toLocaleString()}</strong></div>
                            <div><span>FRESH SCANNER SETUPS</span><strong>{freshMarketRecommendations.length}</strong></div>
                            <div><span>INDICATOR SIGNALS</span><strong>{indicatorSignals.length} · ADVISORY</strong></div>
                        </div>
                        {freshMarketRecommendations.length > 0 ? (
                            <div className="alpha-bot__candidate-list">
                                {freshMarketRecommendations.slice(0, 4).map(item => (
                                    <article className="alpha-bot__candidate" key={item.symbol + ':' + item.contractType}>
                                        <div><strong>{item.displayName}</strong><small>{item.symbol}</small></div>
                                        <div className="alpha-bot__candidate-meta">
                                            <b>{item.strategy === 'DIGIT_OVER' ? 'DIGIT OVER ' + item.barrier : item.contractType + ' · ' + item.direction}</b>
                                            <span className={item.qualified === true ? 'is-qualified' : 'is-watch'}>{item.qualified === true ? 'MODEL QUALIFIED · NO BUY' : item.qualified === false ? 'WATCH ONLY' : 'STATUS UNAVAILABLE'}</span>
                                            <strong>{item.score}/100</strong>
                                        </div>
                                        <p>{item.entryExplanation || item.invalidation}</p>
                                    </article>
                                ))}
                            </div>
                        ) : (
                            <div className="alpha-bot__market-placeholder">
                                <div className="alpha-bot__scan-icon">⌁</div>
                                <strong>{marketSnapshot.isScanning ? (marketSnapshot.recommendations.length > 0 ? 'Waiting for fresh scanner updates' : 'Live analysis is running') : 'Waiting for live market analysis'}</strong>
                                <p>{marketSnapshot.diagnostics.blocker}</p>
                            </div>
                        )}
                        <div className="alpha-bot__market-actions">
                            <span>{qualifiedMarketSetups} qualified · {freshMarketRecommendations.length - qualifiedMarketSetups} watch · read-only</span>
                            <button type="button" className="alpha-bot__market-open" onClick={onOpenMarketScanner} disabled={!onOpenMarketScanner}>OPEN LIVE MARKET SCANNER <span>↗</span></button>
                        </div>
                        <div className="alpha-bot__opportunity-preview" aria-live="polite">
                            <div className="alpha-bot__panel-heading">
                                <div><span className="alpha-bot__eyebrow">READ-ONLY MODEL PASS</span><h3>Alpha opportunity evaluation</h3></div>
                                <span className="alpha-bot__pill">{evaluationStatus === 'ready' ? 'EVALUATED' : evaluationStatus === 'checking' ? 'ANALYZING' : evaluationStatus === 'unavailable' ? 'UNAVAILABLE' : 'STANDBY'}</span>
                            </div>
                            {opportunityEvaluations.length > 0 ? opportunityEvaluations.slice(0, 4).map((item, index) => (
                                <div className="alpha-bot__candidate" key={item.symbol + ':' + item.family + ':' + index}>
                                    <div><strong>{item.symbol} · {item.family}</strong><small>{item.contractType} {item.modelVersion ? '· ' + item.modelVersion : ''}</small></div>
                                    <div className="alpha-bot__candidate-meta">
                                        <b>{item.status === 'model_candidate' && typeof item.probability === 'number' ? (item.probability * 100).toFixed(1) + '% model probability' : item.status.toUpperCase()}</b>
                                        <span className={item.status === 'model_candidate' ? 'is-qualified' : 'is-watch'}>{item.status === 'model_candidate' ? 'INFERENCE ONLY · NOT APPROVED TO TRADE' : 'HELD'}</span>
                                    </div>
                                    <p>{item.reason}</p>
                                </div>
                            )) : <p className="alpha-bot__market-placeholder">{evaluationStatus === 'checking' ? 'Requesting fresh signed model evaluations…' : evaluationStatus === 'unavailable' ? 'Model evaluation is unavailable. No fallback or trade action is permitted.' : 'Initialize a verified demo session and wait for fresh qualified scanner setups.'}</p>}
                            <div className="alpha-bot__proposal-review">
                                <span className="alpha-bot__eyebrow">LIVE DERIV PROPOSAL REVIEW</span>
                                {proposalEvaluations.length > 0 ? proposalEvaluations.slice(0, 4).map((item, index) => (
                                    <div className="alpha-bot__candidate" key={item.symbol + ':proposal:' + index}>
                                        <div><strong>{item.symbol} · {item.family}</strong><small>{item.contractType} · {item.status.replace('_', ' ').toUpperCase()}</small></div>
                                        {typeof item.askPrice === 'number' && typeof item.payout === 'number' ? (
                                            <div className="alpha-bot__candidate-meta">
                                                <b>Ask {item.askPrice.toFixed(2)} · Payout {item.payout.toFixed(2)}</b>
                                                <span className={item.status === 'positive_ev' ? 'is-qualified' : 'is-watch'}>EV {typeof item.expectedValue === 'number' ? (item.expectedValue >= 0 ? '+' : '') + item.expectedValue.toFixed(3) : '—'}</span>
                                            </div>
                                        ) : null}
                                        <p>{item.reason}</p>
                                    </div>
                                )) : <p className="alpha-bot__market-placeholder">Waiting for a validated model candidate and a fresh Deriv proposal quote.</p>}
                            </div>
                            <div className="alpha-bot__risk-review">
                                <span className="alpha-bot__eyebrow">INDEPENDENT RISK DECISION</span>
                                <div className="alpha-bot__registry-status">
                                    <span>Session exposure</span>
                                    <strong>{serverSession ? formatMoney(serverSession.open_exposure, serverSession.currency) + ' / ' + formatMoney(serverSession.max_combined_exposure, serverSession.currency) : 'Not verified'}</strong>
                                </div>
                                <div className="alpha-bot__registry-status">
                                    <span>Per-trade stake ceiling</span>
                                    <strong>{serverSession ? formatMoney(serverSession.max_stake, serverSession.currency) : 'Not verified'}</strong>
                                </div>
                                {riskDecisions.length > 0 ? riskDecisions.slice(0, 4).map((item, index) => (
                                    <div className="alpha-bot__candidate" key={item.symbol + ':risk:' + index}>
                                        <div><strong>{item.symbol} · {item.family}</strong><small>{item.status === 'risk_eligible_for_review' ? 'ELIGIBLE FOR SERVER RESERVATION REVIEW' : 'RISK BLOCKED'}</small></div>
                                        <div className="alpha-bot__candidate-meta">
                                            <b>Stake {formatMoney(item.stake, serverSession?.currency || 'USD')}</b>
                                            <span className={item.status === 'risk_eligible_for_review' ? 'is-qualified' : 'is-watch'}>Projected exposure {formatMoney(item.projectedExposure, serverSession?.currency || 'USD')}</span>
                                        </div>
                                        <p>{item.reason}</p>
                                    </div>
                                )) : <p className="alpha-bot__market-placeholder">No positive-EV proposal is currently eligible for risk review.</p>}
                            </div>
                            <small>Risk evaluation is read-only and selects at most one highest-EV candidate. The server must still perform an atomic risk reservation. No purchase is authorized.</small>
                        </div>
                        <AlphaBotIndicatorPanel symbols={freshMarketRecommendations.map(item => item.symbol)} onSignalsChange={handleIndicatorSignalsChange} />
                        <div className="alpha-bot__contract-tags"><span>RISE / FALL</span><span>EVEN / ODD</span><span>OVER / UNDER</span><span>MATCH / DIFFER</span></div>
                    </article>

                    <article className="alpha-bot__panel alpha-bot__panel--intelligence" id="alpha-bot-intelligence">
                        <div className="alpha-bot__panel-heading"><div><span className="alpha-bot__eyebrow">MODEL CONSENSUS</span><h3>Intelligence ensemble</h3></div><span className="alpha-bot__pill">{registryState === 'ready' ? 'REGISTRY LOADED' : registryState === 'checking' ? 'CHECKING' : 'HOLD'}</span></div>
                        <div className="alpha-bot__registry-status"><span>Validated registry</span><strong>{registryState === 'ready' ? approvedModelCount + ' approved artifacts' : registryState === 'empty' ? '0 approved artifacts' : registryState === 'unavailable' ? 'Unavailable' : 'Checking…'}</strong></div>
                        <div className="alpha-bot__ensemble">
                            {['Statistical models', 'Machine learning', 'Technical strategies', 'Regime detection'].map((item, index) => <div key={item}><span className="alpha-bot__ensemble-icon">{['∑', '◇', '⌁', '◉'][index]}</span><span>{item}</span><b>{index === 1 ? registryState === 'ready' ? 'REGISTRY' : registryState.toUpperCase() : 'ADVISORY'}</b></div>)}
                        </div>
                        <p className="alpha-bot__panel-footnote">The shared Hybrid Prediction Engine supplies approved model candidates only after strict registry checks. Candidates remain subject to live technical, adaptive-regime, contract-availability and server-side risk gates; this page does not authorize purchases.</p>
                    </article>

                    <article className="alpha-bot__panel alpha-bot__panel--notifications" id="alpha-bot-settings">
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

                    <article className="alpha-bot__panel alpha-bot__panel--history" id="alpha-bot-history">
                        <div className="alpha-bot__panel-heading">
                            <div><span className="alpha-bot__eyebrow">AUDIT LEDGER</span><h3>Recent activity</h3></div>
                            <span className="alpha-bot__pill">{(serverSession?.recentTrades?.length ?? 0) + (serverSession?.recentEvents?.length ?? 0)} RECORDS</span>
                        </div>
                        {serverSession ? (
                            <>
                                {(serverSession.recentTrades?.length ?? 0) > 0 && (
                                    <div className="alpha-bot__candidate-list">
                                        <strong>Trade ledger</strong>
                                        {serverSession.recentTrades?.map(trade => (
                                            <article className="alpha-bot__candidate" key={trade.id}>
                                                <div><strong>{trade.symbol} · {trade.contract_type}</strong><small>{new Date(trade.created_at).toLocaleString()}</small></div>
                                                <div className="alpha-bot__candidate-meta">
                                                    <b>{trade.status.toUpperCase()}</b>
                                                    <span>{formatMoney(Number(trade.stake), trade.currency)} stake</span>
                                                    <strong>{trade.profit === null ? '—' : formatMoney(Number(trade.profit), trade.currency)}</strong>
                                                </div>
                                            </article>
                                        ))}
                                    </div>
                                )}
                                {(serverSession.recentEvents?.length ?? 0) > 0 && (
                                    <div className="alpha-bot__candidate-list">
                                        <strong>Session events</strong>
                                        {serverSession.recentEvents?.map(event => (
                                            <article className="alpha-bot__candidate" key={event.id}>
                                                <div><strong>{event.event_type.replace(/_/g, ' ').toUpperCase()}</strong><small>{new Date(event.created_at).toLocaleString()}</small></div>
                                                <div className="alpha-bot__candidate-meta"><b>{event.severity.toUpperCase()}</b></div>
                                            </article>
                                        ))}
                                    </div>
                                )}
                                {(serverSession.recentTrades?.length ?? 0) === 0 && (serverSession.recentEvents?.length ?? 0) === 0 && (
                                    <div className="alpha-bot__empty-history"><span>⌗</span><strong>No activity recorded</strong><p>The verified server ledger has no trade or session events for this session yet.</p></div>
                                )}
                            </>
                        ) : (
                            <div className="alpha-bot__empty-history"><span>⌗</span><strong>Ledger unavailable</strong><p>Connect and verify a Deriv demo account to retrieve account-scoped session history.</p></div>
                        )}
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
