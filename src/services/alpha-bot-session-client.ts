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
};

type SessionResponse = {
    session?: AlphaBotServerSession | null;
    outstandingTrades?: Array<{ tradeId: string; status: 'purchase_pending' | 'purchase_unknown' | 'open' }>;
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

/** Read-only server verification; a successful response confirms this token owns the selected active demo account. */
export async function getAlphaBotSessionStatus(
    accessToken: string,
    accountId: string
): Promise<AlphaBotServerSession | null> {
    const payload = await requestSession(accessToken, { action: 'status', accountId });
    return payload.session ?? null;
}

/** Returns server-ledger trades requiring recovery after a browser or device reconnect. */
export async function getAlphaBotOutstandingTrades(
    accessToken: string,
    accountId: string
): Promise<Array<{ tradeId: string; status: 'purchase_pending' | 'purchase_unknown' | 'open' }>> {
    const payload = await requestSession(accessToken, { action: 'status', accountId });
    return Array.isArray(payload.outstandingTrades) ? payload.outstandingTrades : [];
}

/** Refresh the server heartbeat only for an already-running session. */
export async function heartbeatAlphaBotServerSession(
    accessToken: string,
    accountId: string,
    sessionId: string
): Promise<boolean> {
    const payload = await requestSession(accessToken, {
        action: 'heartbeat',
        accountId,
        sessionId,
    });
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
            action: 'stop',
            accountId,
            sessionId: session.id,
            reason: 'user_requested',
        });
        if (stopped.stopRequested !== true) {
            throw new Error(stopped.note || 'The server did not confirm the STOP request.');
        }
    } else if (session.state !== 'stopping') {
        throw new Error('There is no active session to stop.');
    }

    const confirmed = await requestSession(accessToken, {
        action: 'confirm_stop',
        accountId,
        sessionId: session.id,
    });
    return {
        state: confirmed.state || (confirmed.stopConfirmed ? 'stopped' : 'stopping'),
        stopConfirmed: confirmed.stopConfirmed === true,
        note: confirmed.note || 'STOP state updated by the server.',
    };
}
