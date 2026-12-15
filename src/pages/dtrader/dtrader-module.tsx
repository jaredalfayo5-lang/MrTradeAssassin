import React from 'react';
import Trader from '../../external/deriv-dtrader-v1/packages/trader/src/index';
import { MemoryRouter } from 'react-router-dom-v5';
import initCoreStore from 'CoreApp/initStore';
import AppNotificationMessages from 'CoreApp/Containers/app-notification-messages';
import BinarySocket from 'CoreServices/ws-methods';
import { useApiBase } from '@/hooks/useApiBase';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';

type Session = { ws_url: string; account_id: string; account_type: 'demo' | 'real' };
type Runtime = { root_store: any; account_id: string };
let runtime: Runtime | null = null;
let runtimePromise: Promise<Runtime> | null = null;
const getSession = async (accountId: string, accounts: unknown[]): Promise<Session> => {
    const storedAuth = sessionStorage.getItem('auth_info');
    const stored = storedAuth
        ? (JSON.parse(storedAuth) as { access_token?: string; expires_at?: number; refresh_token?: string })
        : null;
    let token =
        stored?.access_token && (!stored.expires_at || Date.now() < stored.expires_at) ? stored.access_token : null;
    if (!token && stored?.refresh_token) {
        const refreshed = await OAuthTokenExchangeService.refreshAccessToken(stored.refresh_token);
        token = refreshed.access_token || OAuthTokenExchangeService.getAccessToken();
    }
    if (!token) throw new Error('Deriv session expired. Reconnect your account in MrTradeAssassin.');
    const list = accounts as Array<{ loginid?: string; is_virtual?: number; account_type?: string }>;
    const account = list.find(item => item.loginid === accountId);
    const account_type =
        account?.account_type === 'demo' || account?.account_type === 'real'
            ? account.account_type
            : account?.is_virtual === 1 || /^(VRTC|VR|DEM)/.test(accountId)
              ? 'demo'
              : 'real';
    return {
        ws_url: await DerivWSAccountsService.fetchOTPWebSocketURL(token, accountId),
        account_id: accountId,
        account_type,
    };
};
const connect = async (session: Session): Promise<Runtime> => {
    if (!runtime) {
        if (!runtimePromise)
            runtimePromise = initCoreStore(AppNotificationMessages, session)
                .then(root_store => {
                    runtime = { root_store, account_id: session.account_id };
                    return runtime;
                })
                .finally(() => {
                    runtimePromise = null;
                });
        return runtimePromise;
    }
    if (runtime.account_id !== session.account_id) {
        runtime.root_store.client.setIsLoggingIn(true);
        runtime.root_store.client.setExternalSession(true);
        localStorage.setItem('active_loginid', session.account_id);
        sessionStorage.setItem('active_loginid', session.account_id);
        localStorage.setItem('account_type', session.account_type);
        BinarySocket.setWSUrl(session.ws_url);
        BinarySocket.closeAndOpenNewConnection();
        await BinarySocket.wait('balance');
        runtime.account_id = session.account_id;
    }
    return runtime;
};

export default function DtraderModule() {
    const { isAuthorized, activeLoginid, accountList } = useApiBase();
    const [connected, setConnected] = React.useState<Runtime | null>(runtime);
    const [error, setError] = React.useState('');
    const [loading, setLoading] = React.useState(false);
    React.useEffect(() => {
        let cancelled = false;
        if (!isAuthorized || !activeLoginid) {            if (runtime) {
                BinarySocket.setWSUrl(null);
                BinarySocket.closeAndOpenNewConnection();
                runtime.account_id = '';
            }
            setConnected(null);
            setError('Connect your Deriv account to use Dtrader.');
            return;
        }
        if (runtime?.account_id === activeLoginid && BinarySocket.hasReadyState(1)) {
            setConnected(runtime);
            setError('');
            setLoading(false);
            return;
        }
        setLoading(true);
        setError('');
        getSession(activeLoginid, accountList)
            .then(session => (cancelled ? null : connect(session)))
            .then(value => {
                if (!cancelled && value) setConnected(value);
            })
            .catch(reason => {
                if (!cancelled) setError(reason instanceof Error ? reason.message : 'Unable to connect Dtrader.');
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [isAuthorized, activeLoginid, accountList]);
    if (error)
        return (
            <div
                style={{
                    minHeight: '55vh',
                    display: 'grid',
                    placeItems: 'center',
                    padding: 24,
                    color: 'var(--text-general)',
                }}
            >
                {error}
            </div>
        );
    if (loading || !connected)
        return (
            <div
                style={{
                    minHeight: '55vh',
                    display: 'grid',
                    placeItems: 'center',
                    padding: 24,
                    color: 'var(--text-general)',
                }}
            >
                Connecting original DTrader V1 to your Deriv account…
            </div>
        );
    return (
        <div className='trade-assassin-dtrader-v1' style={{ width: '100%', minHeight: '75vh' }}>
            <div id='derivatives_trader' />
            <MemoryRouter>
                <Trader passthrough={{ root_store: connected.root_store, WS: BinarySocket }} />
            </MemoryRouter>
        </div>
    );
}