import { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import './landing-page.scss';

const LandingPage = () => {
    const [isRedirecting, setIsRedirecting] = useState(false);
    const [loginError, setLoginError] = useState('');
    const [isBooting, setIsBooting] = useState(true);
    const [bootProgress, setBootProgress] = useState(0);

    useEffect(() => {
        const startedAt = Date.now();
        const timer = window.setInterval(() => {
            const elapsed = Date.now() - startedAt;
            setBootProgress(Math.min(100, Math.round((elapsed / 4200) * 100)));
            if (elapsed >= 4600) {
                window.clearInterval(timer);
                setBootProgress(100);
                window.setTimeout(() => setIsBooting(false), 420);
            }
        }, 45);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        let audio: HTMLAudioElement | null = null;
        let objectUrl = '';
        let audioReady = false;
        let playbackStarted = false;
        let playPending = false;
        let disposed = false;
        let userGestureSeen = false;

        const removeGestureListeners = () => {
            window.removeEventListener('pointerdown', onUserGesture, true);
            window.removeEventListener('touchend', onUserGesture, true);
            window.removeEventListener('keydown', onUserGesture, true);
            window.removeEventListener('click', onUserGesture, true);
        };

        const attemptPlayback = () => {
            if (!audioReady || !audio || playbackStarted || playPending || disposed || !userGestureSeen) return;
            playPending = true;
            // play() is invoked directly from the captured user gesture to satisfy
            // mobile browser autoplay policies.
            const result = audio.play();
            if (!result) {
                playPending = false;
                return;
            }
            result.then(() => {
                playbackStarted = true;
                playPending = false;
                removeGestureListeners();
            }).catch(error => {
                playPending = false;
                // Keep listening: Android may reject a gesture if media decoding
                // has not completed yet. A later tap/key press retries playback.
                console.warn('MrTradeAssassin welcome audio playback was blocked:', error);
            });
        };

        function onUserGesture() {
            userGestureSeen = true;
            attemptPlayback();
        }

        // Capture phase ensures the first tap is seen even when it targets a
        // nested React control or an element that stops event propagation.
        window.addEventListener('pointerdown', onUserGesture, true);
        window.addEventListener('touchend', onUserGesture, { capture: true, passive: true });
        window.addEventListener('keydown', onUserGesture, true);
        window.addEventListener('click', onUserGesture, true);

        fetch('/mta-welcome.mp3.b64', { cache: 'force-cache' })
            .then(response => {
                if (!response.ok) throw new Error('Welcome audio asset unavailable');
                return response.text();
            })
            .then(encoded => {
                if (disposed) return;
                const cleanBase64 = encoded.replace(/\s/g, '');
                const binary = window.atob(cleanBase64);
                const bytes = new Uint8Array(binary.length);
                for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
                const audioBlob = new Blob([bytes], { type: 'audio/mpeg' });
                objectUrl = URL.createObjectURL(audioBlob);
                audio = new Audio();
                audio.preload = 'auto';
                audio.volume = 1;
                audio.src = objectUrl;
                audio.addEventListener('canplay', () => {
                    audioReady = true;
                    // Do not call play() asynchronously after an earlier tap:
                    // wait for a fresh gesture so mobile browsers accept it.
                    // Do not clear the captured gesture when decoding completes. If the visitor's
                    // first tap happened during preload, immediately attempt playback;
                    // if the browser rejects it, the listeners remain for the next tap.
                    if (userGestureSeen) attemptPlayback();
                }, { once: true });
                audio.addEventListener('error', () => {
                    console.error('MrTradeAssassin welcome audio could not be decoded.');
                });
                audio.load();
            })
            .catch(error => {
                console.error('MrTradeAssassin welcome audio failed to load:', error);
            });

        return () => {
            disposed = true;
            removeGestureListeners();
            if (audio) {
                audio.pause();
                audio.removeAttribute('src');
                audio.load();
            }
            if (objectUrl) URL.revokeObjectURL(objectUrl);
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
        <>
            {isBooting && <div className='mta-boot-screen' role='status' aria-live='polite' aria-label='Loading MrTradeAssassin'>
                <div className='mta-boot-ambient' />
                <div className='mta-boot-grid' />
                <div className='mta-boot-floats' aria-hidden='true'>
                    <span className='mta-boot-token token-a'>↗</span><span className='mta-boot-token token-b'>✦</span>
                    <span className='mta-boot-token token-c'>▥</span><span className='mta-boot-token token-d'>↗</span>
                    <span className='mta-boot-token token-e'>✧</span><span className='mta-boot-token token-f'>▥</span>
                </div>
                <section className='mta-boot-panel'>
                    <div className='mta-boot-cinematic' aria-hidden='true'>
                        <div className='mta-boot-stars' />
                        <div className='mta-boot-energy energy-one' />
                        <div className='mta-boot-energy energy-two' />
                        <div className='mta-boot-ring ring-one' />
                        <div className='mta-boot-ring ring-two' />
                        <div className='mta-boot-ring ring-three' />
                        <div className='mta-boot-logo-reveal'><img src='/mrtradeassassin-logo.webp' alt='' /></div>
                        <div className='mta-boot-flash' />
                    </div>
                    <div className='mta-boot-brand'>
                        <div className='mta-boot-logo'><img src='/mrtradeassassin-logo.webp' alt='MrTradeAssassin logo' /></div>
                        <div><strong>MrTradeAssassin</strong><span>ANALYZE · STRATEGIZE · PROFIT</span><b>THE MARKET IS YOUR BATTLEFIELD</b></div>
                    </div>
                    <div className='mta-boot-chart' aria-hidden='true'><svg viewBox='0 0 560 120' preserveAspectRatio='none'><path d='M0 90 L45 84 L82 94 L120 62 L158 74 L196 42 L235 58 L275 35 L315 49 L352 23 L392 38 L432 18 L470 32 L515 10 L560 16' fill='none' stroke='#39ff14' strokeWidth='3'/><path d='M0 90 L45 84 L82 94 L120 62 L158 74 L196 42 L235 58 L275 35 L315 49 L352 23 L392 38 L432 18 L470 32 L515 10 L560 16 L560 120 L0 120Z' fill='url(#mtaBootFill)'/><defs><linearGradient id='mtaBootFill' x1='0' x2='0' y1='0' y2='1'><stop offset='0%' stopColor='#39ff14' stopOpacity='.2'/><stop offset='100%' stopColor='#39ff14' stopOpacity='0'/></linearGradient></defs></svg></div>
                    <div className='mta-boot-status'><span className='mta-boot-spinner' /> <span>{bootProgress >= 88 ? 'Finalizing your command centre…' : 'Initializing MrTradeAssassin session…'}</span></div>
                    <div className='mta-boot-progress'><span style={{ width: bootProgress + '%' }} /></div>
                    <div className='mta-boot-percent'>{bootProgress}%</div>
                    <small>SECURE DERIV WORKSPACE · {new Date().getFullYear()}</small>
                </section>
            </div>}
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
        </>
    );
};

export default LandingPage;
