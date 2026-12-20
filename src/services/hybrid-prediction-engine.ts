/**
 * @deprecated Compatibility adapter. The single implementation now lives in
 * ai-prediction-engine.ts; keep these exports only for unmigrated callers.
 */
export {
    analyzeAIMarket,
    evaluateAISignal,
    analyzeHybridMarket,
    evaluateHybridSignal,
} from '@/services/ai-prediction-engine';
export type {
    AIPredictionAnalysis,
    AIBotFamily,
    AIModelCandidate,
    AISignalDecision,
    HybridPredictionAnalysis,
    HybridBotFamily,
    HybridModelPrediction,
    HybridSignalDecision,
} from '@/services/ai-prediction-engine';
