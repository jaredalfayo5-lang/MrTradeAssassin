import { evaluateHybridSignal, type HybridPredictionAnalysis } from '../hybrid-prediction-engine';

const readyAnalysis = (overrides: Partial<HybridPredictionAnalysis> = {}) => ({
    symbol: 'R_100',
    status: 'READY',
    direction: 'BULLISH',
    technical: { status: 'READY', direction: 'BULLISH', score: 90, reasons: [] },
    adaptive: { regime: 'NORMAL' },
    agreement: 'ALIGNED',
    advisoryScore: 82,
    eligibleForExecution: false,
    reasons: ['Technical and adaptive checks aligned.'],
    calculatedAt: Date.now(),
    ...overrides,
}) as unknown as HybridPredictionAnalysis;

const prediction = {
    type: 'CALL',
    score: 91,
    detail: 'Validated model output',
    validationAccuracy: 0.61,
    validationBrier: 0.19,
};

describe('Hybrid Prediction Engine single signal authority', () => {
    it('waits when no shared live analysis is available', () => {
        expect(evaluateHybridSignal(null, null, 'rise-fall').status).toBe('WAITING');
    });
    it('waits during adaptive warm-up', () => {
        expect(evaluateHybridSignal(readyAnalysis({ status: 'ADAPTIVE_WARMUP' }), prediction, 'rise-fall').status).toBe('WAITING');
    });
    it('holds when no approved model produces a prediction', () => {
        const result = evaluateHybridSignal(readyAnalysis(), null, 'rise-fall');
        expect(result.status).toBe('HOLD');
        expect(result.reason).toContain('No approved, validated model');
    });
    it('holds when model and technical direction disagree', () => {
        const result = evaluateHybridSignal(readyAnalysis({ direction: 'BEARISH' }), prediction, 'rise-fall');
        expect(result.status).toBe('HOLD');
        expect(result.reason).toContain('disagree');
    });
    it('issues only aligned signals and caps the score by hybrid analysis', () => {
        const result = evaluateHybridSignal(readyAnalysis(), prediction, 'rise-fall');
        expect(result.status).toBe('SIGNAL');
        expect(result.prediction?.score).toBe(82);
        expect(result.prediction?.detail).toContain('Hybrid regime NORMAL');
    });
    it('holds during adaptive regime shifts for every bot family', () => {
        expect(evaluateHybridSignal(readyAnalysis({ adaptive: { regime: 'SHIFTING' } as any }), prediction, 'over-under').status).toBe('HOLD');
    });
});
