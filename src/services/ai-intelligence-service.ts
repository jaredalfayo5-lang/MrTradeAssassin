/**
 * Asynchronous OpenAI review channel.
 * Reviews model diagnostics only; it never emits or authorizes a trade signal.
 * Review caches and throttles are scoped to the selected Deriv account.
 */
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';

const ENDPOINT = 'https://calcoydizouivldqlvpn.supabase.co/functions/v1/ai-market-intelligence';
export type AIReview = {
    assessment: 'NO_ANOMALY' | 'INSPECT' | 'INSUFFICIENT_CONTEXT';
    notes: string[];
    reviewedAt: number;
};
const latestReviews = new Map<string, AIReview>();
const pending = new Map<string, Promise<void>>();
const lastRequested = new Map<string, number>();

const reviewCacheKey = (accountId: string, symbol: string, family: string) =>
    [accountId || 'unselected-account', symbol, family].join(':');
const throttleKeyFor = (accountId: string, symbol: string) =>
    [accountId || 'unselected-account', symbol].join(':');

export function getLatestAIReview(symbol: string, family: string, accountId = ''): AIReview | null {
    return latestReviews.get(reviewCacheKey(accountId, symbol, family)) || null;
}

/** Fire-and-forget, throttled review. A failure never changes the quantitative decision. */
export function requestAIReview(input: {
    symbol: string;
    family: string;
    modelVersion: string;
    validationAccuracy: number;
    validationBrier: number;
    probabilities: number[];
    regime: string;
    technicalDirection: string;
    reasons: string[];
    accountId?: string;
}): void {
    const accountId = input.accountId || '';
    const reviewKey = reviewCacheKey(accountId, input.symbol, input.family);
    const throttleKey = throttleKeyFor(accountId, input.symbol);
    const now = Date.now();
    if (pending.has(throttleKey) || now - (lastRequested.get(throttleKey) || 0) < 300_000) return;
    const token = OAuthTokenExchangeService.getAccessToken();
    if (!token) return;
    lastRequested.set(throttleKey, now);
    const task = fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({
            symbol: input.symbol, family: input.family, modelVersion: input.modelVersion,
            validationAccuracy: input.validationAccuracy, validationBrier: input.validationBrier,
            probabilities: input.probabilities, regime: input.regime,
            technicalDirection: input.technicalDirection, reasons: input.reasons.slice(0, 6),
            accountId,
        }),
    }).then(async response => {
        if (!response.ok) return;
        const result = await response.json();
        if (!['NO_ANOMALY', 'INSPECT', 'INSUFFICIENT_CONTEXT'].includes(result?.assessment)) return;
        const notes = Array.isArray(result.notes)
            ? result.notes.filter((value: unknown) => typeof value === 'string').slice(0, 3)
            : [];
        latestReviews.set(reviewKey, { assessment: result.assessment, notes, reviewedAt: Date.now() });
    }).catch(() => {
        // OpenAI review is optional diagnostics and must not interrupt scanning.
    }).finally(() => pending.delete(throttleKey));
    pending.set(throttleKey, task);
}
