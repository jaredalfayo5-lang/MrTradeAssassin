import { lazy, Suspense } from 'react';
import React from 'react';
import { createBrowserRouter, createRoutesFromElements, Route, RouterProvider } from 'react-router-dom';
import ChunkLoader from '@/components/loader/chunk-loader';
import LocalStorageSyncWrapper from '@/components/localStorage-sync-wrapper';
import RoutePromptDialog from '@/components/route-prompt-dialog';
import { useAccountSwitching } from '@/hooks/useAccountSwitching';
import { useLanguageFromURL } from '@/hooks/useLanguageFromURL';
import { useOAuthCallback } from '@/hooks/useOAuthCallback';
import { clearCSRFToken } from '@/components/shared/utils/config/config';
import { StoreProvider } from '@/hooks/useStore';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { initializeI18n, localize, TranslationProvider } from '@deriv-com/translations';
import CoreStoreProvider from './CoreStoreProvider';
import './app-root.scss';

const Layout = lazy(() => import('../components/layout'));
const AppRoot = lazy(() => import('./app-root'));
const LandingPage = lazy(() => import('../pages/landing-page'));

const i18nInstance = initializeI18n({ cdnUrl: '' });

const LanguageHandler = ({ children }: { children: React.ReactNode }) => {
    useLanguageFromURL();
    return <>{children}</>;
};

const router = createBrowserRouter(
    createRoutesFromElements(
        <Route
            path='/'
            element={
                <Suspense fallback={<ChunkLoader message={localize('Please wait while we connect to the server...')} />}>
                    <TranslationProvider defaultLang='EN' i18nInstance={i18nInstance}>
                        <LanguageHandler>
                            <StoreProvider>
                                <LocalStorageSyncWrapper>
                                    <RoutePromptDialog />
                                    <CoreStoreProvider>
                                        <Layout />
                                    </CoreStoreProvider>
                                </LocalStorageSyncWrapper>
                            </StoreProvider>
                        </LanguageHandler>
                    </TranslationProvider>
                </Suspense>
            }
        >
            <Route index element={<LandingPage />} />
            <Route path='dashboard' element={<AppRoot />} />
            <Route path='auth/deriv/callback' element={<AppRoot />} />
            <Route path='callback' element={<AppRoot />} />
        </Route>
    )
);

function App() {
    const { isProcessing, isValid, params, error, cleanupURL } = useOAuthCallback();
    const [callbackError, setCallbackError] = React.useState<string | null>(null);
    const [retryCount, setRetryCount] = React.useState(0);
    const [isRetrying, setIsRetrying] = React.useState(false);
    useAccountSwitching();

    React.useEffect(() => {
        if (!isProcessing && isValid && params.code) {
            let active = true;
            setCallbackError(null);
            setIsRetrying(true);

            OAuthTokenExchangeService.exchangeCodeForToken(params.code)
                .then(response => {
                    if (!active) return;
                    if (response.access_token) {
                        // Only discard OAuth state after the token is safely persisted.
                        clearCSRFToken();
                        cleanupURL();
                        window.location.replace('/dashboard');
                    } else {
                        setCallbackError(
                            response.error_description ||
                                'We could not complete sign-in. Check your connection and retry.',
                        );
                        setIsRetrying(false);
                    }
                })
                .catch(exchangeError => {
                    if (!active) return;
                    console.error('Deriv token exchange request failed:', exchangeError);
                    setCallbackError('Your connection was interrupted. Your sign-in request is still available; retry when the network is stable.');
                    setIsRetrying(false);
                });

            return () => {
                active = false;
            };
        }

        if (!isProcessing && error) {
            console.error('OAuth callback error:', error);
        }
        return undefined;
    }, [isProcessing, isValid, params.code, error, cleanupURL, retryCount]);

    return (
        <>
            <RouterProvider router={router} />
            {isValid && callbackError && (
                <div
                    role='alert'
                    style={{
                        position: 'fixed',
                        inset: 0,
                        zIndex: 10000,
                        display: 'grid',
                        placeItems: 'center',
                        padding: 20,
                        background: 'rgba(3, 8, 6, 0.88)',
                        backdropFilter: 'blur(12px)',
                    }}
                >
                    <div
                        style={{
                            width: 'min(100%, 420px)',
                            padding: 24,
                            borderRadius: 18,
                            border: '1px solid rgba(57,255,20,.28)',
                            background: '#0B1210',
                            color: '#F4F8F5',
                            boxShadow: '0 20px 70px rgba(0,0,0,.5)',
                        }}
                    >
                        <h2 style={{ margin: '0 0 10px', fontSize: 20 }}>Connection interrupted</h2>
                        <p style={{ margin: '0 0 20px', color: '#B8C7BE', lineHeight: 1.6 }}>
                            {callbackError}
                        </p>
                        <button
                            type='button'
                            disabled={isRetrying}
                            onClick={() => setRetryCount(count => count + 1)}
                            style={{
                                width: '100%',
                                minHeight: 48,
                                border: 0,
                                borderRadius: 10,
                                background: '#39FF14',
                                color: '#061006',
                                fontWeight: 700,
                                cursor: isRetrying ? 'wait' : 'pointer',
                                opacity: isRetrying ? 0.65 : 1,
                            }}
                        >
                            {isRetrying ? 'Reconnecting…' : 'Retry sign-in'}
                        </button>
                    </div>
                </div>
            )}
        </>
    );
}

export default App;
