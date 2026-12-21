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
        const signals = Array.isArray(payload?.signals) ? payload.signals as CentralSignal[] : [];
        cachedSignals = signals;
        lastFetchAt = Date.now();
        return cachedSignals;
    }).catch(error => {
        // A missing or unavailable central source must fail closed, never fall back
        // to an internal predictor or fabricate a signal.
        cachedSignals = [];
        lastFetchAt = Date.now();
        console.warn('Central signal source unavailable; Assassin bots remain on HOLD.', error);
        return cachedSignals;
    }).finally(() => { inFlight = null; });
    return inFlight;
}
