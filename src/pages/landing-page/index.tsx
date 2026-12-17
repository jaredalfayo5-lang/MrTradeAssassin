import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './landing-page.scss';

const LandingPage = () => {
    const [isRedirecting, setIsRedirecting] = useState(false);
    const [loginError, setLoginError] = useState('');
    useEffect(() => {
        if (!('speechSynthesis' in window)) return;
        const storageKey = 'mta-welcome-voice-played';
        let voiceStarted = sessionStorage.getItem(storageKey) === '1';
        let activeUtterance: SpeechSynthesisUtterance | null = null;
        const speakWelcome = () => {
            if (voiceStarted) return;
            const narration = new SpeechSynthesisUtterance(
                'Welcome to MrTradeAssassin. The market is your battlefield. Analyze. Strategize. Profit.'
            );
            activeUtterance = narration;
            narration.lang = 'en-GB';
            narration.rate = 0.82;
            narration.pitch = 0.48;
            narration.volume = 1;
            const englishVoices = window.speechSynthesis.getVoices().filter(voice => /^en(-|_)/i.test(voice.lang));
            const deepMaleVoice = englishVoices.find(voice => /david|daniel|alex|male|mark/i.test(voice.name));
            if (deepMaleVoice) narration.voice = deepMaleVoice;
            narration.onstart = () => {
                voiceStarted = true;
                sessionStorage.setItem(storageKey, '1');
                window.removeEventListener('pointerdown', startOnFirstInteraction);
                window.removeEventListener('keydown', startOnFirstInteraction);
            };
            narration.onerror = () => { activeUtterance = null; };
            window.speechSynthesis.cancel();
            window.speechSynthesis.speak(narration);
        };
        const startOnFirstInteraction = () => {
            // Retry after a normal page interaction if the browser blocked audible autoplay.
            if (!voiceStarted) speakWelcome();
        };
        speakWelcome();
        window.addEventListener('pointerdown', startOnFirstInteraction);
        window.addEventListener('keydown', startOnFirstInteraction);
        return () => {
            window.removeEventListener('pointerdown', startOnFirstInteraction);
            window.removeEventListener('keydown', startOnFirstInteraction);
            if (activeUtterance && window.speechSynthesis.speaking) window.speechSynthesis.cancel();
        };
    }, []);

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
                    <div className='mta-cinematic-stage' aria-label='Cinematic MrTradeAssassin scene: the logo Assassin descends, draws a sword and strikes a market-chart target'>
                        <div className='mta-stage-sky' />
                        <div className='mta-stage-grid' />
                        <div className='mta-stage-market' aria-hidden='true'>
                            <span className='mta-stage-candle candle-1' /><span className='mta-stage-candle candle-2' />
                            <span className='mta-stage-candle candle-3' /><span className='mta-stage-candle candle-4' />
                            <span className='mta-stage-candle candle-5' /><span className='mta-stage-candle candle-6' />
                            <span className='mta-stage-candle candle-7' /><span className='mta-stage-candle candle-8' />
                            <span className='mta-stage-candle candle-9' /><span className='mta-stage-candle candle-10' />
                            <span className='mta-stage-candle candle-11' /><span className='mta-stage-candle candle-12' />
                        </div>
                        <div className='mta-stage-assassin'><img src='/mrtradeassassin-logo.webp' alt='The original MrTradeAssassin hooded character' /></div>
                        <div className='mta-stage-sword' aria-hidden='true' />
                        <div className='mta-stage-slash' aria-hidden='true' />
                        <div className='mta-stage-impact' aria-hidden='true' />
                        <div className='mta-stage-caption'><span>THE MARKET IS THE TARGET</span><b>ANALYZE · STRATEGIZE · PROFIT</b></div>
                        <span className='mta-stage-scanline' aria-hidden='true' />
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

            <section className='mta-market-ribbon' aria-label='Platform capabilities'>
                <span>MRTRADEASSASSIN INTELLIGENCE</span><i /> <span>DERIV-POWERED TOOLS</span><i /> <span>MANUAL & AUTOMATED WORKFLOWS</span><i /> <span>DEMO-FIRST RISK CONTROLS</span>
            </section>

            <section className='mta-welcome' aria-labelledby='mta-welcome-title'>
                <div className='mta-welcome__intro'>
                    <div className='mta-eyebrow'><span /> YOUR TRADING COMMAND CENTRE</div>
                    <h2 id='mta-welcome-title'>Welcome to <em>MrTradeAssassin.</em></h2>
                    <p>One workspace for market intelligence, manual trading and strategy automation. Explore the tools, connect your Deriv account securely and choose how you want to trade.</p>
                </div>
                <div className='mta-welcome__grid'>
                    <article><b>01</b><h3>Explore your dashboard</h3><p>Start from a clear command centre for your trading tools and account.</p></article>
                    <article><b>02</b><h3>Analyse the markets</h3><p>Review the Signal Center and market-analysis modules before making decisions.</p></article>
                    <article><b>03</b><h3>Trade manually</h3><p>Use a dedicated DTrader-style terminal for chart-led, user-directed trading.</p></article>
                    <article><b>04</b><h3>Build your strategy</h3><p>Create visual strategies with the original Deriv Blockly Bot Builder.</p></article>
                    <article><b>05</b><h3>Explore trading bots</h3><p>Access Free Bots and your connected analysis tools in one place.</p></article>
                    <article><b>06</b><h3>Stay in control</h3><p>Test with Demo first, review risk settings and confirm every live-trading action.</p></article>
                </div>
            </section>

            <section className='mta-feature-strip' id='platform'>
                <article><span>01</span><div><h3>Manual Trader</h3><p>A dedicated DTrader-style workspace for chart-based manual trading.</p></div></article>
                <article><span>02</span><div><h3>Market intelligence</h3><p>Review Signal Center analysis and your market research tools.</p></div></article>
                <article><span>03</span><div><h3>Visual Bot Builder</h3><p>Keep the original Deriv Blockly workspace and its native strategy blocks.</p></div></article>
                <article><span>04</span><div><h3>Free Bots & analysis</h3><p>Access your existing bots, Volatility Prophet and Pro Analysis modules.</p></div></article>
                <article><span>05</span><div><h3>Account control</h3><p>Switch clearly between Demo and Real and review execution settings.</p></div></article>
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
