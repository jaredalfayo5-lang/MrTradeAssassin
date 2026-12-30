export type AlphaBotServerSession = {
    id: string;
    state: 'idle' | 'running' | 'paused' | 'stopping' | 'stopped';
    environment: 'demo';
    currency: string;
    stop_loss: number;
    target_profit: number;
    max_stake: number;
    max_combined_exposure: number;
    realized_pnl: number;
    open_exposure: number;
    revision: number;
    stop_reason: string | null;
    started_at: string | null;
    stopped_at: string | null;
    heartbeat_at: string | null;
    created_at: string;
    updated_at: string;
    outstandingTrades?: Array<{ tradeId: string; status: 'purchase_pending' | 'purchase_unknown' | 'open' }>;
    recentTrades?: Array<{ id: string; symbol: string; contract_type: string; status: string; stake: number; payout: number | null; profit: number | null; currency: string; created_at: string; settled_at: string | null }>;
    recentEvents?: Array<{ id: number; event_type: string; severity: 'info' | 'warning' | 'critical'; details: Record<string, unknown>; created_at: string }>;
};

type SessionResponse = {
    session?: AlphaBotServerSession | null;
    sessionId?: string;
    currency?: string;
    environment?: 'demo';
    executionEnabled?: boolean;
    outstandingTrades?: Array<{ tradeId: string; status: 'purchase_pending' | 'purchase_unknown' | 'open' }>;
    recentTrades?: AlphaBotServerSession['recentTrades'];
    recentEvents?: AlphaBotServerSession['recentEvents'];
    reconciliationRequired?: boolean;
    stopRequested?: boolean;
    stopConfirmed?: boolean;
    state?: string;
    note?: string;
    error?: string;
};

const SESSION_ENDPOINT = 'https://calcoydizouivldqlvpn.supabase.co/functions/v1/alpha-bot-session';

async function requestSession(
    accessToken: string,
    body: Record<string, unknown>
): Promise<SessionResponse> {
    if (!accessToken || accessToken.length < 20) throw new Error('Deriv authorization is unavailable.');
    const response = await fetch(SESSION_ENDPOINT, {
        method: 'POST',
        headers: {
            Authorization: 'Bearer ' + accessToken,
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(9000),
        cache: 'no-store',
    });
    const payload = await response.json().catch(() => ({})) as SessionResponse;
    if (!response.ok) {
        throw new Error(payload.error || 'Alpha Bot session service is unavailable.');
    }
    return payload;
}

/**
 * Creates a server-authoritative demo session with the user's risk limits.
 * The endpoint deliberately returns executionEnabled=false: session creation
 * alone never authorizes a purchase.
 */
export async function startAlphaBotServerSession(
    accessToken: string,
    accountId: string,
    risk: { stopLoss: number; targetProfit: number; maxStake: number; maxCombinedExposure: number },
    currency: string
): Promise<{ sessionId: string; currency: string; executionEnabled: false }> {
    if (!accountId || accountId.length > 64) throw new Error('A verified Deriv demo account is required.');
    if (![risk.stopLoss, risk.targetProfit, risk.maxStake, risk.maxCombinedExposure].every(value => Number.isFinite(value) && value > 0) ||
        risk.maxStake > risk.maxCombinedExposure) {
        throw new Error('Invalid Alpha Bot risk limits.');
    }
    if (!/^[A-Z]{3,8}$/.test(currency)) throw new Error('A verified account currency is required.');
    const payload = await requestSession(accessToken, {
        action: 'start',
        accountId,
        stopLoss: risk.stopLoss,
        targetProfit: risk.targetProfit,
        maxStake: risk.maxStake,
        maxCombinedExposure: risk.maxCombinedExposure,
        currency,
    });
    if (payload.environment !== 'demo' || payload.executionEnabled !== false ||
        typeof payload.sessionId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.sessionId) ||
        payload.currency !== currency) {
        throw new Error('The server did not confirm a safe demo-only session.');
    }
    return { sessionId: payload.sessionId, currency: payload.currency, executionEnabled: false };
}

/** Read-only server verification; a successful response confirms this token owns the selected active demo account. */
export async function getAlphaBotSessionStatus(
    accessToken: string,
    accountId: string
): Promise<AlphaBotServerSession | null> {
    const payload = await requestSession(accessToken, { action: 'status', accountId });
    if (!payload.session) return null;
    return {
        ...payload.session,
        outstandingTrades: Array.isArray(payload.outstandingTrades) ? payload.outstandingTrades : [],
        recentTrades: Array.isArray(payload.recentTrades) ? payload.recentTrades : [],
        recentEvents: Array.isArray(payload.recentEvents) ? payload.recentEvents : [],
    };
}

/** Refresh the server heartbeat only for an already-running session. */
export async function heartbeatAlphaBotServerSession(
    accessToken: string,
    accountId: string,
    sessionId: string
): Promise<boolean> {
    const payload = await requestSession(accessToken, { action: 'heartbeat', accountId, sessionId });
    return payload.state === 'running';
}

/** Request STOP, then confirm only when the server reports every tracked contract reconciled. */
export async function stopAlphaBotServerSession(
    accessToken: string,
    accountId: string,
    session: AlphaBotServerSession
): Promise<{ state: string; stopConfirmed: boolean; note: string }> {
    if (session.state === 'running' || session.state === 'paused') {
        const stopped = await requestSession(accessToken, {
            action: 'stop', accountId, sessionId: session.id, reason: 'user_requested',
        });
        if (stopped.stopRequested !== true) {
            throw new Error(stopped.note || 'The server did not confirm the STOP request.');
        }
    } else if (session.state !== 'stopping') {
        throw new Error('There is no active session to stop.');
    }
    const confirmed = await requestSession(accessToken, { action: 'confirm_stop', accountId, sessionId: session.id });
    return {
        state: confirmed.state || (confirmed.stopConfirmed ? 'stopped' : 'stopping'),
        stopConfirmed: confirmed.stopConfirmed === true,
        note: confirmed.note || 'STOP state updated by the server.',
    };
}
