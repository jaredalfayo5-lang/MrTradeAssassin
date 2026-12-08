import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './landing-page.scss';

const LandingPage = () => {
    const [isRedirecting, setIsRedirecting] = useState(false);
    const [loginError, setLoginError] = useState('');
    const [isSpeaking, setIsSpeaking] = useState(false);

    useEffect(() => () => {
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    }, []);

    const handleWelcomeVoice = () => {
        if (!('speechSynthesis' in window)) {
            setLoginError('Voice narration is not supported by this browser.');
            return;
        }
        if (isSpeaking) {
            window.speechSynthesis.cancel();
            setIsSpeaking(false);
            return;
        }
        const narration = new SpeechSynthesisUtterance(
            'Welcome to Trade Assassin. Your trading command centre. Explore the Trade Assassin Signal Center for market scanning and signal analysis. Build strategies with the visual Deriv Bot Builder. Explore Free Bots, Volatility Prophet, and Pro Analysis. Review your settings, use demo mode to test, and stay in control of every trading decision. Trade Assassin. Analyse. Strategise. Execute with discipline.'
        );
        narration.lang = 'en-GB';
        narration.rate = 0.94;
        narration.pitch = 0.9;
        narration.volume = 1;
        narration.onstart = () => setIsSpeaking(true);
        narration.onend = () => setIsSpeaking(false);
        narration.onerror = () => setIsSpeaking(false);
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(narration);
    };

    const handleLogin = async () => {
        if (isRedirecting) return;
        setLoginError('');
        setIsRedirecting(true);
        try {
            const url = await generateOAuthURL();
            if (!url) throw new Error('Deriv sign-in could not be prepared. Please check the app configuration.');
            window.location.assign(url);
        } catch (error) {
            setLoginError(error instanceof Error ? error.message : 'Unable to start Deriv sign-in.');
            setIsRedirecting(false);
        }
    };

    const handleSignup = async () => {
        if (isRedirecting) return;
        setLoginError('');
        setIsRedirecting(true);
        try {
            const url = await generateOAuthURL('registration');
            if (!url) throw new Error('Deriv registration could not be prepared. Please check the app configuration.');
            window.location.assign(url);
        } catch (error) {
            setLoginError(error instanceof Error ? error.message : 'Unable to start Deriv registration.');
            setIsRedirecting(false);
        }
    };

    return (
        <main className='mta-landing'>
            <div className='mta-landing__glow mta-landing__glow--one' />
            <div className='mta-landing__glow mta-landing__glow--two' />
            <header className='mta-nav'>
                <a className='mta-brand' href='/' aria-label='MrTradeAssassin home'>
                    <img src='/mrtradeassassin-logo.webp' alt='MrTradeAssassin' />
                    <span>MRTRADE<span>ASSASSIN</span></span>
                </a>
                <nav className='mta-nav__links' aria-label='Main navigation'>
                    <a href='#platform'>Platform</a>
                    <a href='#workflow'>How it works</a>
                    <a href='#safety'>Risk awareness</a>
                </nav>
                <button className='mta-button mta-button--outline mta-nav__login' onClick={handleLogin} disabled={isRedirecting}>
                    {isRedirecting ? 'Connecting…' : 'Log in'}
                </button>
            </header>

            <section className='mta-hero'>
                <div className='mta-hero__copy'>
                    <div className='mta-hero__brand-orbit' aria-label='Trade Assassin animated logo'>
                        <span className='mta-hero__orbit mta-hero__orbit--one' />
                        <span className='mta-hero__orbit mta-hero__orbit--two' />
                        <span className='mta-hero__logo-core'><img src='/mrtradeassassin-logo.webp' alt='Trade Assassin logo' /></span>
                        <span className='mta-hero__orbit-label'>TRADE ASSASSIN · COMMAND CENTRE</span>
                    </div>
                    <div className='mta-eyebrow'><span /> DERIV-POWERED VISUAL BOT WORKSPACE</div>
                    <h1>Build your strategy.<br /><em>Own your process.</em></h1>
                    <p className='mta-hero__lead'>
                        A focused workspace for building, testing and managing automated trading strategies.
                        Connect your Deriv account and keep your trading workflow in one place.
                    </p>
                    <div className='mta-hero__actions'>
                        <button className='mta-button mta-button--primary' onClick={handleLogin} disabled={isRedirecting}>
                            {isRedirecting ? 'Connecting to Deriv…' : 'Connect with Deriv'} <span aria-hidden='true'>↗</span>
                        </button>
                        <a className='mta-button mta-button--ghost' href='/dashboard'>Explore workspace <span aria-hidden='true'>→</span></a>
                    </div>
                    <div className='mta-hero__voice-row'>
                        <button className='mta-voice-button' type='button' onClick={handleWelcomeVoice} aria-pressed={isSpeaking}>
                            <span aria-hidden='true'>{isSpeaking ? 'Ⅱ' : '▶'}</span> {isSpeaking ? 'Stop welcome voice' : 'Hear the Trade Assassin welcome'}
                        </button>
                        <span className='mta-voice-caption'>Spoken platform introduction · English</span>
                    </div>
                    <div className='mta-login-note'>Secure sign-in through Deriv OAuth. MrTradeAssassin never asks for your Deriv password.</div>
                    {loginError && <div className='mta-login-error' role='alert'>{loginError}</div>}
                    <div className='mta-proof-row'>
                        <div><strong>VISUAL</strong><span>Strategy builder</span></div>
                        <i />
                        <div><strong>CONNECTED</strong><span>Deriv account access</span></div>
                        <i />
                        <div><strong>CONTROLLED</strong><span>Manual workflow</span></div>
                    </div>
                </div>

                <div className='mta-preview' aria-label='Illustrative preview of the trading workspace'>
                    <div className='mta-preview__top'>
                        <div className='mta-preview__lights'><b /><b /><b /></div>
                        <span>MRTRADEASSASSIN / WORKSPACE</span>
                        <span className='mta-preview__status'><i /> PREVIEW</span>
                    </div>
                    <div className='mta-preview__body'>
                        <div className='mta-preview__side'>
                            <div className='mta-preview__mini-logo'>M<span>TA</span></div>
                            <b className='active'>▦</b><b>⌁</b><b>◈</b><b>⚙</b>
                        </div>
                        <div className='mta-preview__main'>
                            <div className='mta-preview__heading'><div><small>TRADING WORKSPACE</small><h3>Strategy overview</h3></div><span>DEMO PREVIEW</span></div>
                            <div className='mta-preview__metrics'>
                                <div><small>MARKET</small><strong>Volatility Index</strong><em>Illustrative</em></div>
                                <div><small>STRATEGY</small><strong>Digit sequence</strong><em className='lime'>Builder ready</em></div>
                                <div><small>EXECUTION</small><strong>Manual control</strong><em className='cyan'>Not connected</em></div>
                            </div>
                            <div className='mta-chart'>
                                <div className='mta-chart__labels'><span>MARKET MOVEMENT</span><span>ILLUSTRATIVE DATA</span></div>
                                <svg viewBox='0 0 560 190' role='img' aria-label='Decorative sample price line, not live market data' preserveAspectRatio='none'>
                                    <defs><linearGradient id='mtaFill' x1='0' x2='0' y1='0' y2='1'><stop offset='0%' stopColor='#b7f34b' stopOpacity='.22' /><stop offset='100%' stopColor='#b7f34b' stopOpacity='0' /></linearGradient></defs>
                                    <path d='M0 148 L28 135 L55 143 L82 111 L110 119 L138 86 L165 102 L194 78 L220 91 L247 58 L275 70 L302 45 L330 66 L358 39 L385 54 L412 29 L440 49 L468 20 L496 42 L524 18 L560 26 L560 190 L0 190 Z' fill='url(#mtaFill)' />
                                    <path d='M0 148 L28 135 L55 143 L82 111 L110 119 L138 86 L165 102 L194 78 L220 91 L247 58 L275 70 L302 45 L330 66 L358 39 L385 54 L412 29 L440 49 L468 20 L496 42 L524 18 L560 26' fill='none' stroke='#b7f34b' strokeWidth='2.8' vectorEffect='non-scaling-stroke' />
                                    <path d='M0 45 H560 M0 92 H560 M0 139 H560' stroke='#8fa1b7' strokeOpacity='.13' strokeDasharray='4 6' />
                                </svg>
                                <div className='mta-chart__axis'><span>SESSION START</span><span>WORKSPACE PREVIEW</span><span>SESSION END</span></div>
                            </div>
                            <div className='mta-preview__builder'>
                                <div><span className='block block--lime'>WHEN</span><span className='block block--blue'>MARKET CONDITION</span><span className='block block--purple'>CHECK RULES</span></div>
                                <span className='mta-preview__builder-label'>VISUAL STRATEGY BUILDER</span>
                            </div>
                        </div>
                    </div>
                    <div className='mta-preview__disclaimer'>Illustrative interface only · no live prices or performance claims</div>
                </div>
            </section>

            <section className='mta-feature-strip' id='platform'>
                <article><span>01</span><div><h3>Visual strategy building</h3><p>Assemble trading logic with an intuitive block-based builder.</p></div></article>
                <article><span>02</span><div><h3>Deriv account connection</h3><p>Authorize securely and access supported account information.</p></div></article>
                <article><span>03</span><div><h3>Workflow control</h3><p>Review your setup and stay in control of when you run it.</p></div></article>
            </section>

            <section className='mta-workflow' id='workflow'>
                <div><div className='mta-eyebrow'><span /> A CLEARER WORKFLOW</div><h2>From idea to<br /><em>structured execution.</em></h2></div>
                <div className='mta-steps'>
                    <article><b>01</b><h3>Connect</h3><p>Sign in through Deriv's secure authorization flow.</p></article>
                    <article><b>02</b><h3>Build</h3><p>Use the visual builder to arrange and configure your strategy.</p></article>
                    <article><b>03</b><h3>Review</h3><p>Check your settings and understand the risks before running anything.</p></article>
                </div>
            </section>

            <section className='mta-safety' id='safety'>
                <div className='mta-safety__icon'>!</div>
                <div><h3>Trade with awareness. Stay in control.</h3><p>Trading involves risk and losses are possible. Tools and automation do not guarantee results. Review every strategy, use demo mode to test, and only trade with money you can afford to lose.</p></div>
            </section>

            <footer className='mta-footer'>
                <a className='mta-brand' href='/'><img src='/mrtradeassassin-logo.webp' alt='' /><span>MRTRADE<span>ASSASSIN</span></span></a>
                <span>Analyze. Strategize. Stay in control.</span>
                <a href='/dashboard'>Open workspace →</a>
                <small>MrTradeAssassin is an independent trading interface and is not a financial adviser.</small>
            </footer>
        </main>
    );
};

export default LandingPage;
