export type AlphaBotContractFamily = 'rise-fall' | 'over-under' | 'even-odd' | 'matches-differs';

export type AlphaBotInferenceCandidate = {
    sessionId: string;
    symbol: string;
    family: AlphaBotContractFamily;
    direction: string;
    barrier?: string | null;
    probability: number;
    contractType: string;
    modelVersion: string;
    issuedAt: number;
    marketEpoch: number;
    attestation: string;
};

export type AlphaBotProposalResult = {
    candidate: {
        symbol: string;
        family: AlphaBotContractFamily;
        contractType: string;
        direction: string;
        barrier: string | null;
        duration: 1;
        durationUnit: 't';
        currency: string;
        stake: number;
        proposalId: string;
        askPrice: number;
        payout: number;
        breakEvenProbability: number;
        modelProbability: number;
        modelVersion: string;
        expectedValue: number;
        requiredProbability: number;
        positiveExpectedValue: boolean;
        quoteReceivedAt: string;
        quoteExpiresAt: number | string | null;
    };
    risk: Record<string, unknown>;
    reservation: {
        created?: boolean;
        trade_id?: string;
        status?: string;
        stake_reserved?: boolean;
        execution_authorized?: boolean;
    } | null;
    stakeReserved?: boolean;
    executionAuthorized?: boolean;
};

export type AlphaBotExecutionResult = {
    purchased?: boolean;
    demoExecutionCompleted?: boolean;
    environment?: 'demo';
    status?: string;
    tradeId?: string;
    contractId?: string;
    retryAllowed?: false;
    reconcileRequired?: boolean;
    error?: string;
    reason?: string;
};

const FUNCTION_BASE = 'https://calcoydizouivldqlvpn.supabase.co/functions/v1';
const ENDPOINTS = {
    inference: FUNCTION_BASE + '/alpha-bot-inference',
    proposal: FUNCTION_BASE + '/alpha-bot-proposal-check',
    execute: FUNCTION_BASE + '/alpha-bot-execute',
    reconcile: FUNCTION_BASE + '/alpha-bot-reconcile',
} as const;

async function post<T>(
    endpoint: string,
    accessToken: string,
    payload: Record<string, unknown>,
    timeoutMs = 10000
): Promise<T> {
    if (!accessToken || accessToken.length < 20) {
        throw new Error('Deriv demo authorization is unavailable.');
    }
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
            Authorization: 'Bearer ' + accessToken,
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
        const code = typeof body.error === 'string' ? body.error : 'alpha_bot_service_error';
        throw new Error(code);
    }
    return body as T;
}

/** Requests a short-lived, server-signed model decision bound to this exact active demo session. */
export async function requestAlphaBotInference(input: {
    accessToken: string;
    accountId: string;
    sessionId: string;
    symbol: string;
    family: AlphaBotContractFamily;
}): Promise<AlphaBotInferenceCandidate | null> {
    const result = await post<{ status: string; candidate?: AlphaBotInferenceCandidate }>(
        ENDPOINTS.inference,
        input.accessToken,
        {
            accountId: input.accountId,
            sessionId: input.sessionId,
            symbol: input.symbol,
            family: input.family,
        },
        12000
    );
    return result.status === 'candidate' && result.candidate ? result.candidate : null;
}

export type AlphaBotIndicatorAuthorization = {
    authorized: true;
    environment: 'demo';
    source: 'technical-indicators';
    version: string;
    direction: 'RISE' | 'FALL';
    contractType: 'CALL' | 'PUT';
    score: number;
    entryPrice: number;
    tickEpoch: number;
    issuedAt: number;
    expiresAt: number;
    authorization: string;
    note: string;
};

/** Requests a short-lived, server-signed indicator decision; this is not purchase authorization. */
export async function requestAlphaBotIndicatorAuthorization(input: {
    accessToken: string;
    accountId: string;
    sessionId: string;
    symbol: string;
}): Promise<AlphaBotIndicatorAuthorization | null> {
    let result: AlphaBotIndicatorAuthorization | { authorized?: false; error?: string };
    try {
        result = await post<AlphaBotIndicatorAuthorization | { authorized?: false; error?: string }>(
            FUNCTION_BASE + '/alpha-bot-indicator-inference',
            input.accessToken,
            { accountId: input.accountId, sessionId: input.sessionId, symbol: input.symbol },
            12000
        );
    } catch (error) {
        // A valid HOLD is a normal scan result, not an execution failure.
        if (error instanceof Error && error.message === 'no_aligned_indicator_signal') return null;
        throw error;
    }
    if (result.authorized !== true) return null;
    const candidate = result as AlphaBotIndicatorAuthorization;
    if (candidate.authorized !== true || candidate.environment !== 'demo' ||
        candidate.source !== 'technical-indicators' || !candidate.authorization ||
        !['RISE', 'FALL'].includes(candidate.direction) ||
        candidate.contractType !== (candidate.direction === 'RISE' ? 'CALL' : 'PUT') ||
        !Number.isFinite(candidate.score) || candidate.score < 0 || candidate.score > 100 ||
        !Number.isFinite(candidate.entryPrice) || candidate.entryPrice <= 0 ||
        !Number.isFinite(candidate.tickEpoch) || !Number.isFinite(candidate.issuedAt) ||
        !Number.isFinite(candidate.expiresAt) || candidate.expiresAt <= Date.now() ||
        candidate.expiresAt - candidate.issuedAt > 10_000) {
        throw new Error('indicator_authorization_response_invalid');
    }
    return candidate;
}

export type AlphaBotIndicatorReservationResult = {
    environment: 'demo';
    source: 'technical-indicators';
    reservation: { trade_id?: string; status?: string; stake_reserved?: boolean; execution_authorized?: boolean } | null;
    executionAuthorized: false;
    stakeReserved: true;
    quote: { symbol: string; contractType: 'CALL' | 'PUT'; stake: number; askPrice: number; payout: number; currency: string; proposalId: string; quoteExpiresAt: string };
};

/** Verifies the signed indicator decision and reserves demo risk without inventing a probability. */
export async function reserveAlphaBotIndicatorProposal(input: {
    accessToken: string;
    accountId: string;
    sessionId: string;
    symbol: string;
    stake: number;
    currency: string;
    authorization: AlphaBotIndicatorAuthorization;
    idempotencyKey: string;
}): Promise<AlphaBotIndicatorReservationResult> {
    if (!Number.isFinite(input.stake) || input.stake <= 0 ||
        !/^[A-Za-z0-9:_-]{16,128}$/.test(input.idempotencyKey)) {
        throw new Error('invalid_indicator_reservation_request');
    }
    const result = await post<AlphaBotIndicatorReservationResult>(
        FUNCTION_BASE + '/alpha-bot-indicator-proposal', input.accessToken, {
            accountId: input.accountId, sessionId: input.sessionId, symbol: input.symbol,
            stake: input.stake, currency: input.currency,
            authorization: input.authorization.authorization, idempotencyKey: input.idempotencyKey,
        }, 12000
    );
    const q = result.quote, r = result.reservation;
    const expiry = Date.parse(q?.quoteExpiresAt ?? '');
    if (result.environment !== 'demo' || result.source !== 'technical-indicators' ||
        result.executionAuthorized !== false || result.stakeReserved !== true ||
        !r?.trade_id || r.status !== 'proposal_approved' || r.stake_reserved !== true ||
        r.execution_authorized !== false || q?.symbol !== input.symbol ||
        q.contractType !== input.authorization.contractType || q.stake !== input.stake ||
        q.currency !== input.currency || !q.proposalId || !Number.isFinite(q.askPrice) ||
        q.askPrice <= 0 || !Number.isFinite(q.payout) || q.payout <= q.askPrice ||
        !Number.isFinite(expiry) || expiry <= Date.now()) {
        throw new Error('indicator_reservation_response_unverified');
    }
    return result;
}

/** Obtains a fresh one-tick proposal and optionally reserves risk atomically on the server. */
export async function reserveAlphaBotProposal(input: {
    accessToken: string;
    accountId: string;
    sessionId: string;
    symbol: string;
    family: AlphaBotContractFamily;
    direction: string;
    barrier?: string | null;
    stake: number;
    currency: string;
    attestation: string;
    idempotencyKey: string;
}): Promise<AlphaBotProposalResult> {
    if (!Number.isFinite(input.stake) || input.stake <= 0) {
        throw new Error('invalid_stake');
    }
    if (!/^[A-Za-z0-9:_-]{16,128}$/.test(input.idempotencyKey)) {
        throw new Error('invalid_idempotency_key');
    }
    const result = await post<AlphaBotProposalResult>(ENDPOINTS.proposal, input.accessToken, {
        action: 'reserve',
        accountId: input.accountId,
        sessionId: input.sessionId,
        symbol: input.symbol,
        family: input.family,
        direction: input.direction,
        barrier: input.barrier ?? null,
        stake: input.stake,
        currency: input.currency,
        modelAttestation: input.attestation,
        idempotencyKey: input.idempotencyKey,
    }, 12000);
    const quote = result.candidate;
    const expiryRaw = quote?.quoteExpiresAt;
    const expiry = typeof expiryRaw === 'number'
        ? (expiryRaw < 10_000_000_000 ? expiryRaw * 1000 : expiryRaw)
        : typeof expiryRaw === 'string'
            ? (Number.isFinite(Number(expiryRaw))
                ? (Number(expiryRaw) < 10_000_000_000 ? Number(expiryRaw) * 1000 : Number(expiryRaw))
                : Date.parse(expiryRaw))
            : NaN;
    const expectedValue = quote
        ? quote.modelProbability * quote.payout - quote.askPrice
        : NaN;
    const quoteReceivedAt = Date.parse(quote?.quoteReceivedAt ?? '');
    const quoteAge = Date.now() - quoteReceivedAt;
    const reservation = result.reservation;
    if (!quote || quote.symbol !== input.symbol || quote.family !== input.family ||
        quote.contractType !== (input.family === 'rise-fall'
            ? (input.direction === 'rise' ? 'CALL' : 'PUT')
            : input.family === 'over-under'
                ? (input.direction === 'over' ? 'DIGITOVER' : 'DIGITUNDER')
                : input.family === 'even-odd'
                    ? (input.direction === 'even' ? 'DIGITEVEN' : 'DIGITODD')
                    : (input.direction === 'matches' ? 'DIGITMATCH' : 'DIGITDIFF')) ||
        quote.direction !== input.direction || quote.barrier !== (input.barrier ?? null) ||
        quote.stake !== input.stake || quote.currency !== input.currency ||
        quote.duration !== 1 || quote.durationUnit !== 't' ||
        !quote.proposalId || !Number.isFinite(quote.askPrice) || quote.askPrice <= 0 ||
        !Number.isFinite(quote.payout) || quote.payout <= quote.askPrice ||
        !Number.isFinite(quote.modelProbability) || quote.modelProbability <= 0 ||
        quote.modelProbability >= 1 ||
        Math.abs(quote.breakEvenProbability - quote.askPrice / quote.payout) > 1e-8 ||
        Math.abs(quote.expectedValue - expectedValue) > 1e-8 ||
        quote.requiredProbability < quote.breakEvenProbability + 0.02 - 1e-8 ||
        quote.modelProbability < quote.requiredProbability || quote.positiveExpectedValue !== true ||
        expectedValue <= 0 || !Number.isFinite(quoteReceivedAt) || quoteAge < -5_000 ||
        quoteAge > 10_000 || !Number.isFinite(expiry) || expiry <= Date.now() ||
        !reservation?.trade_id || reservation.status !== 'proposal_approved' ||
        reservation.stake_reserved !== true || reservation.execution_authorized !== false ||
        result.stakeReserved !== true || result.executionAuthorized !== false) {
        throw new Error('atomic_reservation_response_failed_independent_validation');
    }
    return result;
}

/**
 * Fetches a live one-tick Deriv proposal and calculates payout/EV without
 * creating an atomic reservation. This endpoint is preview-only.
 */
export async function previewAlphaBotProposal(input: {
    accessToken: string;
    accountId: string;
    sessionId: string;
    symbol: string;
    family: AlphaBotContractFamily;
    direction: string;
    barrier?: string | null;
    stake: number;
    currency: string;
    attestation: string;
}): Promise<AlphaBotProposalResult> {
    if (!Number.isFinite(input.stake) || input.stake <= 0) {
        throw new Error('invalid_stake');
    }
    const result = await post<AlphaBotProposalResult & {
        executionAuthorized?: boolean;
        stakeReserved?: boolean;
    }>(ENDPOINTS.proposal, input.accessToken, {
        action: 'preview',
        accountId: input.accountId,
        sessionId: input.sessionId,
        symbol: input.symbol,
        family: input.family,
        direction: input.direction,
        barrier: input.barrier ?? null,
        stake: input.stake,
        currency: input.currency,
        modelAttestation: input.attestation,
    }, 12000);
    const quote = result.candidate;
    if (!quote || quote.symbol !== input.symbol || quote.family !== input.family ||
        quote.currency !== input.currency || quote.stake !== input.stake ||
        !quote.proposalId || !Number.isFinite(quote.askPrice) || quote.askPrice <= 0 ||
        !Number.isFinite(quote.payout) || quote.payout <= quote.askPrice ||
        !Number.isFinite(quote.modelProbability) || quote.modelProbability <= 0 ||
        quote.modelProbability >= 1 || !Number.isFinite(quote.breakEvenProbability) ||
        !Number.isFinite(quote.expectedValue) || !Number.isFinite(quote.requiredProbability) ||
        result.reservation !== null || result.stakeReserved !== false || result.executionAuthorized !== false) {
        throw new Error('proposal_preview_response_invalid');
    }
    return result;
}

/** Sends exactly one purchase request for an already reserved proposal; this client never retries. */
export async function executeAlphaBotDemoTrade(input: {
    accessToken: string;
    accountId: string;
    tradeId: string;
}): Promise<AlphaBotExecutionResult> {
    const result = await post<AlphaBotExecutionResult>(ENDPOINTS.execute, input.accessToken, {
        environment: 'demo',
        confirmDemoExecution: true,
        accountId: input.accountId,
        tradeId: input.tradeId,
    }, 15000);
    if (result.reconcileRequired === true) return result;
    if (result.purchased !== true || result.environment !== 'demo' ||
        result.demoExecutionCompleted !== true || result.status !== 'open' ||
        typeof result.contractId !== 'string' || !result.contractId ||
        result.retryAllowed !== false) {
        throw new Error('demo_execution_response_unverified');
    }
    return result;
}

/** Reconciles pending, ambiguous or open trades; it is deliberately separate from purchase. */
export async function reconcileAlphaBotDemoTrade(input: {
    accessToken: string;
    accountId: string;
    tradeId: string;
}): Promise<AlphaBotExecutionResult> {
    return post<AlphaBotExecutionResult>(ENDPOINTS.reconcile, input.accessToken, {
        accountId: input.accountId,
        tradeId: input.tradeId,
    }, 15000);
}
