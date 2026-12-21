import type { AIBotId, AIPrediction } from '@/pages/assassin-super-bots/ai-prediction';
import type { AISignalDecision } from '@/services/ai-prediction-engine';

type CentralSignal = {
  signal_id: string; market: string; contract_type: 'EVEN_ODD' | 'OVER_UNDER' | 'MATCHES_DIFFERS' | 'RISE_FALL';
  prediction: 'EVEN' | 'ODD' | 'OVER' | 'UNDER' | 'MATCHES' | 'DIFFERS' | 'RISE' | 'FALL'; barrier: number | null;
  confidence: number; created_at: string; expires_at: string; model_version: string;
  status: string;
};
const latest = new Map<string, CentralSignal[]>();
const lastPoll = new Map<string, number>();
const pending = new Map<string, Promise<void>>();
const families: Record<AIBotId, CentralSignal['contract_type'] | null> = {
  'even-odd': 'EVEN_ODD', 'over-under': 'OVER_UNDER',
  'matches-differs': 'MATCHES_DIFFERS', 'rise-fall': 'RISE_FALL',
};
export function refreshCentralSignals(market: string, force = false): void {
  const now = Date.now();
  if (!force && now - (lastPoll.get(market) || 0) < 1500) return;
  if (pending.has(market)) return;
  lastPoll.set(market, now);
  const task = fetch('/api/central-signals?market=' + encodeURIComponent(market), {
    headers: { Accept: 'application/json' }, cache: 'no-store',
  }).then(async response => {
    if (!response.ok) throw new Error('Central signal service unavailable');
    const payload = await response.json();
    const rows = Array.isArray(payload?.signals) ? payload.signals : [];
    latest.set(market, rows.filter((s: CentralSignal) =>
      s && s.market === market && s.status === 'APPROVED' &&
      Number.isFinite(Number(s.confidence)) && Number(s.confidence) >= 0.8 &&
      Date.parse(s.expires_at) > Date.now() && Date.parse(s.created_at) <= Date.now() + 2000
    ));
  }).catch(() => {
    // Keep the last server-issued signal only until its own expiry; never create a local substitute.
  }).finally(() => pending.delete(market));
  pending.set(market, task);
}
export function getCentralSignalDecision(symbol: string, botId: AIBotId, lastTickAt: number): AISignalDecision {
  const contract = families[botId];
  if (!contract) return { status: 'HOLD', prediction: null, analysis: null, reason: 'The central server has not enabled this contract family yet.' };
  if (!lastTickAt || Date.now() - lastTickAt > 15000) return { status: 'WAITING', prediction: null, analysis: null, reason: 'Waiting for fresh Deriv market ticks.' };
  const signal = (latest.get(symbol) || []).find(s => s.contract_type === contract && Date.parse(s.expires_at) > Date.now());
  if (!signal) return { status: 'HOLD', prediction: null, analysis: null, reason: 'The central prediction server has no currently validated signal for this market and contract.' };
  const types: Record<CentralSignal['prediction'], AIPrediction['type']> = {
    EVEN: 'DIGITEVEN', ODD: 'DIGITODD', OVER: 'DIGITOVER', UNDER: 'DIGITUNDER',
    MATCHES: 'DIGITMATCH', DIFFERS: 'DIGITDIFF', RISE: 'CALL', FALL: 'PUT',
  };
  const prediction: AIPrediction = {
    type: types[signal.prediction],
    ...(['OVER_UNDER', 'MATCHES_DIFFERS'].includes(signal.contract_type) ? { barrier: String(signal.barrier) } : {}),
    score: Math.round(Number(signal.confidence) * 100),
    detail: 'CENTRAL AI · ' + signal.model_version + ' · ' + signal.prediction + ' · server-validated holdout · expires ' + signal.expires_at,
    validationAccuracy: 0,
    validationBrier: 1,
    modelVersion: signal.model_version,
  };
  return { status: 'SIGNAL', prediction, analysis: null, reason: 'Signal issued and validated by the independent central prediction server.' };
}
