export type CentralSignal = {
    signal_id: string;
    market: string;
    contract_type: 'EVEN_ODD' | 'OVER_UNDER';
    prediction: 'EVEN' | 'ODD' | 'OVER' | 'UNDER';
    barrier?: number | null;
    confidence: number;
    created_at: string;
    expires_at: string;
    model_version: string;
    status: 'APPROVED';
};

let cachedSignals: CentralSignal[] = [];
let lastFetchAt = 0;
let inFlight: Promise<CentralSignal[]> | null = null;

export async function getLatestCentralSignals(force = false): Promise<CentralSignal[]> {
    const now = Date.now();
    if (!force && now - lastFetchAt < 750) return cachedSignals;
    if (inFlight) return inFlight;
    inFlight = fetch('/api/central-signals', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
    }).then(async response => {
        if (!response.ok) throw new Error(`Central signal API returned HTTP ${response.status}`);
        const payload = await response.json();
        cachedSignals = Array.isArray(payload?.signals) ? payload.signals as CentralSignal[] : [];
        lastFetchAt = Date.now();
        return cachedSignals;
    }).catch(error => {
        cachedSignals = [];
        lastFetchAt = Date.now();
        console.warn('Central signal source unavailable; Assassin bots remain on HOLD.', error);
        return cachedSignals;
    }).finally(() => { inFlight = null; });
    return inFlight;
}

async function postExecution(body: Record<string, unknown>): Promise<boolean> {
    try {
        const response = await fetch('/api/central-signals', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(body),
            cache: 'no-store',
            signal: AbortSignal.timeout(3500),
        });
        return response.ok;
    } catch (error) {
        console.warn('Central signal execution reconciliation failed.', error);
        return false;
    }
}

export function claimCentralSignalExecution(input: {
    signalId: string; contractId: string | number; market: string;
    contractFamily: 'EVEN_ODD' | 'OVER_UNDER'; contractType: string;
    barrier?: string; purchasedAt: string; buyPrice?: number; payout?: number;
}): Promise<boolean> {
    return postExecution({ action: 'claim', ...input });
}

export function settleCentralSignalExecution(input: {
    signalId: string; contractId: string | number;
    outcome: 'WIN' | 'LOSS' | 'VOID'; profit?: number; settledAt?: string;
}): Promise<boolean> {
    return postExecution({ action: 'settle', ...input });
}
