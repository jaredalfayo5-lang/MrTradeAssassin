import { useEffect, useRef, useState } from 'react';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';

// Keep preview-to-preview integration isolated from production aliases.
const getDTraderOrigin = () =>
    typeof window !== 'undefined' && window.location.hostname === 'mrtradeassassin.vercel.app'
        ? 'https://trade-assassin-manual-trader.vercel.app'
        : 'https://trade-assassin-manual-tr-git-71a465-jaredalfayo5-langs-projects.vercel.app';
const BRIDGE_CHANNEL = 'TRADE_ASSASSIN_MANUAL_TRADER';
const BRIDGE_VERSION = 1;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

const isValidDerivSocketUrl = (value: string): boolean => {
    try {
        const url = new URL(value);
        return (
            url.protocol === 'wss:' &&
            /(^|\.)derivws\.com$/i.test(url.hostname) &&
            !url.username &&
            !url.password
        );
    } catch {
        return false;
    }
};

const ClassicDTraderFrame = () => {
    const DTRADER_ORIGIN = getDTraderOrigin();
    const DTRADER_URL = `${DTRADER_ORIGIN}/?trade_assassin=1&theme=dark`;
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const pendingNonces = useRef<Set<string>>(new Set());
    const latestNonce = useRef<string | null>(null);
    const [status, setStatus] = useState('Preparing the classic DTrader workspace…');
    const [error, setError] = useState('');
    const { connectionStatus, isAuthorized, authData, activeLoginid } = useApiBase();

    const accountId = authData?.loginid || activeLoginid;
    const isDemoAccount =
        authData?.is_virtual === 1 && !!accountId && /^(VRT|VRTC)[A-Z0-9]+$/i.test(accountId);
    const isConnected = connectionStatus === CONNECTION_STATUS.OPENED && isAuthorized;

    useEffect(() => {
        const frameWindow = iframeRef.current?.contentWindow;
        if (!frameWindow || !isConnected || !isDemoAccount || !authData || !accountId) return;

        let disposed = false;
        let readyTimeoutId: number | undefined;

        const sendSessionError = (nonce: string, message: string) => {
            if (disposed) return;
            iframeRef.current?.contentWindow?.postMessage(
                {
                    channel: BRIDGE_CHANNEL,
                    version: BRIDGE_VERSION,
                    type: 'SESSION_ERROR',
                    nonce,
                    message,
                },
                DTRADER_ORIGIN
            );
        };

        const handleMessage = async (event: MessageEvent) => {
            if (event.origin !== DTRADER_ORIGIN || event.source !== iframeRef.current?.contentWindow) return;
            if (!isRecord(event.data)) return;

            const message = event.data;
            const nonce = typeof message.nonce === 'string' ? message.nonce : '';
            if (
                message.channel !== BRIDGE_CHANNEL ||
                message.version !== BRIDGE_VERSION ||
                message.type !== 'REQUEST_SESSION' ||
                !/^[0-9a-f-]{36}$/i.test(nonce) ||
                pendingNonces.current.has(nonce)
            ) {
                return;
            }

            pendingNonces.current.add(nonce);
            latestNonce.current = nonce;
            if (readyTimeoutId !== undefined) window.clearTimeout(readyTimeoutId);
            readyTimeoutId = window.setTimeout(() => {
                if (latestNonce.current === nonce) {
                    setStatus('DTrader did not finish connecting.');
                    setError('Reconnect your Deriv demo account, then reload Manual Trader.');
                }
            }, 35000);
            setStatus('Establishing a secure demo-account connection…');
            setError('');

            try {
                const accessToken = OAuthTokenExchangeService.getAccessToken();
                if (!accessToken) {
                    throw new Error('Your Deriv login has expired. Reconnect your demo account and try again.');
                }

                // The OAuth token remains in the parent page. Only a short-lived,
                // account-scoped WebSocket OTP URL is sent to the isolated DTrader frame.
                const socketUrl = await DerivWSAccountsService.fetchOTPWebSocketURL(accessToken, accountId);
                if (!isValidDerivSocketUrl(socketUrl)) {
                    throw new Error('Deriv returned an invalid authenticated WebSocket URL.');
                }

                if (disposed || iframeRef.current?.contentWindow !== event.source) return;

                iframeRef.current.contentWindow?.postMessage(
                    {
                        channel: BRIDGE_CHANNEL,
                        version: BRIDGE_VERSION,
                        type: 'AUTH_SESSION',
                        nonce,
                        accountId,
                        accountType: 'demo',
                        url: socketUrl,
                    },
                    DTRADER_ORIGIN
                );
                setStatus('Secure demo session sent. Waiting for DTrader…');
            } catch (cause) {
                if (readyTimeoutId !== undefined) window.clearTimeout(readyTimeoutId);
                readyTimeoutId = undefined;
                const messageText =
                    cause instanceof Error ? cause.message : 'Unable to establish the Deriv demo session.';
                setError(messageText);
                setStatus('DTrader could not connect.');
                sendSessionError(nonce, messageText);
            } finally {
                pendingNonces.current.delete(nonce);
            }
        };

        const handleFrameMessage = (event: MessageEvent) => {
            if (event.origin !== DTRADER_ORIGIN || event.source !== iframeRef.current?.contentWindow) return;
            if (!isRecord(event.data)) return;

            const message = event.data;
            if (message.channel !== BRIDGE_CHANNEL || message.version !== BRIDGE_VERSION) return;

            if (message.type === 'SESSION_ERROR') {
                if (message.nonce !== latestNonce.current) return;
                if (readyTimeoutId !== undefined) window.clearTimeout(readyTimeoutId);
                readyTimeoutId = undefined;
                setStatus('DTrader could not initialize its demo session.');
                setError(
                    typeof message.message === 'string'
                        ? message.message
                        : 'Reconnect your Deriv demo account and try again.'
                );
                return;
            }

            if (message.type === 'SESSION_READY') {
                if (
                    message.accountId !== accountId ||
                    typeof message.nonce !== 'string' ||
                    message.nonce !== latestNonce.current
                ) {
                    return;
                }
                if (readyTimeoutId !== undefined) window.clearTimeout(readyTimeoutId);
                readyTimeoutId = undefined;
                setStatus(`Connected to Deriv demo account ${accountId}.`);
                setError('');
                return;
            }

            if (message.type === 'LOGOUT_REQUESTED') {
                setStatus('Log out using the account menu on the main MrTradeAssassin page.');
                return;
            }

            if (message.type === 'ACCOUNT_SWITCH_BLOCKED') {
                setStatus('Account switching is managed by MrTradeAssassin. Use the main account selector to change accounts.');
            }
        };

        window.addEventListener('message', handleMessage);
        window.addEventListener('message', handleFrameMessage);
        return () => {
            disposed = true;
            window.removeEventListener('message', handleMessage);
            window.removeEventListener('message', handleFrameMessage);
            pendingNonces.current.clear();
            latestNonce.current = null;
            if (readyTimeoutId !== undefined) window.clearTimeout(readyTimeoutId);
        };
    }, [accountId, authData, isConnected, isDemoAccount, DTRADER_ORIGIN]);

    if (!isConnected) {
        return (
            <section className='classic-dtrader-frame__notice' role='status'>
                <strong>Connect your Deriv demo account</strong>
                <p>The original DTrader workspace will load after the Deriv connection is ready.</p>
            </section>
        );
    }

    if (!isDemoAccount) {
        return (
            <section className='classic-dtrader-frame__notice' role='status'>
                <strong>Demo account required</strong>
                <p>Classic DTrader is currently restricted to demo accounts while its session and purchase flow are verified.</p>
            </section>
        );
    }

    return (
        <section className='classic-dtrader-frame' aria-label='Classic Deriv DTrader'>
            <div className='classic-dtrader-frame__status' role='status' aria-live='polite'>
                <span>{status}</span>
                {error && <span className='classic-dtrader-frame__error'>{error}</span>}
            </div>
            <iframe
                key={accountId}
                ref={iframeRef}
                title='Classic Deriv DTrader'
                src={DTRADER_URL}
                loading='lazy'
                referrerPolicy='strict-origin'
                allow='clipboard-read; clipboard-write'
                style={{
                    display: 'block',
                    width: '100%',
                    height: 'min(860px, 82vh)',
                    minHeight: '600px',
                    border: '1px solid var(--border-normal)',
                    borderRadius: '8px',
                    background: '#080D16',
                }}
            />
        </section>
    );
};

export default ClassicDTraderFrame;
