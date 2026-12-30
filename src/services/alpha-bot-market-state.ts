import type { TradeRecommendation } from '@/services/continuous-market-intelligence.service';

export type AlphaBotScannerDiagnostics = {
    discoveredMarkets: number;
    subscribedMarkets: number;
    failedMarkets: number;
    liveTicks: number;
    candleHistories: number;
    contractsChecked: number;
    qualifiedSetups: number;
    lastAnalysisAt: number | null;
    blocker: string;
};

export type AlphaBotMarketSnapshot = {
    isScanning: boolean;
    isStarting: boolean;
    recommendations: TradeRecommendation[];
    diagnostics: AlphaBotScannerDiagnostics;
    updatedAt: number;
};

export const EMPTY_ALPHA_BOT_MARKET_SNAPSHOT: AlphaBotMarketSnapshot = {
    isScanning: false,
    isStarting: false,
    recommendations: [],
    diagnostics: {
        discoveredMarkets: 0,
        subscribedMarkets: 0,
        failedMarkets: 0,
        liveTicks: 0,
        candleHistories: 0,
        contractsChecked: 0,
        qualifiedSetups: 0,
        lastAnalysisAt: null,
        blocker: 'Waiting for the shared Deriv market scanner.',
    },
    updatedAt: 0,
};

let currentSnapshot: AlphaBotMarketSnapshot = EMPTY_ALPHA_BOT_MARKET_SNAPSHOT;
const listeners = new Set<(snapshot: AlphaBotMarketSnapshot) => void>();

/** Publish read-only scanner state to Alpha Bot without creating another market-data socket. */
export function publishAlphaBotMarketSnapshot(snapshot: AlphaBotMarketSnapshot): void {
    currentSnapshot = snapshot;
    listeners.forEach(listener => listener(currentSnapshot));
}

export function getAlphaBotMarketSnapshot(): AlphaBotMarketSnapshot {
    return currentSnapshot;
}

export function subscribeAlphaBotMarketSnapshot(
    listener: (snapshot: AlphaBotMarketSnapshot) => void
): () => void {
    listeners.add(listener);
    listener(currentSnapshot);
    return () => { listeners.delete(listener); };
}
