import { MIN_LIVE_TICKS, predictWithAI, setValidatedModels } from '../validated-model-inference';

const validRegistryModel = (overrides: Record<string, unknown> = {}) => ({
    model_name: 'rise-fall:R_100',
    model_version: 'walk-forward-v1',
    feature_schema: { features: 76, feature_version: 'compact-v1', horizon: 1, decimals: 2 },
    validation_summary: { passed: true, meanAccuracy: 0.61, meanBrier: 0.19 },
    artifact: {
        family: 'rise-fall',
        weights: [1, ...Array(76).fill(0)],
        normalization: { mean: Array(76).fill(0), scale: Array(76).fill(1) },
        temperature: 1,
    },
    ...overrides,

    it('rejects non-finite and out-of-range calibration temperatures before inference', () => {
        for (const temperature of [Number.NaN, Number.POSITIVE_INFINITY, 0, 0.49, 3.01, '1', null]) {
            setValidatedModels([validRegistryModel({
                artifact: {
                    family: 'rise-fall',
                    weights: [1, ...Array(76).fill(0)],
                    normalization: { mean: Array(76).fill(0), scale: Array(76).fill(1) },
                    temperature,
                },
            })]);
            expect(predictWithAI('R_100', 'rise-fall', quotes, 2)).toBeNull();
        }
    });

    it('uses the neutral calibration default only when temperature is absent', () => {
        const model = validRegistryModel({
            artifact: {
                family: 'rise-fall',
                weights: [1, ...Array(76).fill(0)],
                normalization: { mean: Array(76).fill(0), scale: Array(76).fill(1) },
            },
        });
        setValidatedModels([model]);
        expect(predictWithAI('R_100', 'rise-fall', quotes, 2)?.type).toBe('CALL');
    });

});

const quotes = Array.from({ length: MIN_LIVE_TICKS + 5 }, (_, index) => 100 + index * 0.01);

describe('validated model inference service', () => {
    beforeEach(() => setValidatedModels([]));

    it('does not predict without an approved registry artifact', () => {
        expect(predictWithAI('R_100', 'rise-fall', quotes, 2)).toBeNull();
    });

    it('rejects artifacts that did not pass registry validation', () => {
        setValidatedModels([validRegistryModel({ validation_summary: { passed: false, meanAccuracy: 0.8, meanBrier: 0.1 } })]);
        expect(predictWithAI('R_100', 'rise-fall', quotes, 2)).toBeNull();
    });

    it('rejects incompatible feature schemas', () => {
        setValidatedModels([validRegistryModel({ feature_schema: { features: 75, feature_version: 'compact-v1', horizon: 1 } })]);
        expect(predictWithAI('R_100', 'rise-fall', quotes, 2)).toBeNull();
    });

    it('rejects registry artifacts trained with a different quote precision', () => {
        setValidatedModels([validRegistryModel({ feature_schema: { features: 76, feature_version: 'compact-v1', horizon: 1, decimals: 3 } })]);
        expect(predictWithAI('R_100', 'rise-fall', quotes, 2)).toBeNull();
        setValidatedModels([validRegistryModel({ feature_schema: { features: 76, feature_version: 'compact-v1', horizon: 1 } })]);
        expect(predictWithAI('R_100', 'rise-fall', quotes, 2)).toBeNull();
    });

    it('rejects non-finite model weights and invalid normalization scales', () => {
        const invalidWeights = validRegistryModel({
            artifact: {
                family: 'rise-fall',
                weights: [1, ...Array(75).fill(0), Number.NaN],
                normalization: { mean: Array(76).fill(0), scale: Array(76).fill(1) },
            },
        });
        setValidatedModels([invalidWeights]);
        expect(predictWithAI('R_100', 'rise-fall', quotes, 2)).toBeNull();

        const invalidScale = validRegistryModel({
            artifact: {
                family: 'rise-fall',
                weights: [1, ...Array(76).fill(0)],
                normalization: { mean: Array(76).fill(0), scale: [0, ...Array(75).fill(1)] },
            },
        });
        setValidatedModels([invalidScale]);
        expect(predictWithAI('R_100', 'rise-fall', quotes, 2)).toBeNull();
    });

    it('returns a model candidate only after strict registry validation', () => {
        setValidatedModels([validRegistryModel()]);
        const prediction = predictWithAI('R_100', 'rise-fall', quotes, 2);
        expect(prediction?.type).toBe('CALL');
        expect(prediction?.modelVersion).toBe('walk-forward-v1');
        expect(prediction?.validationAccuracy).toBe(0.61);
        expect(prediction?.validationBrier).toBe(0.19);
    });

    it('accepts valid ten-class models with multiclass Brier scores above one', () => {
        const model = validRegistryModel({
            model_name: 'matches-differs:R_100',
            validation_summary: { passed: true, meanAccuracy: 0.18, meanBrier: 1.2 },
            artifact: {
                family: 'matches-differs',
                weights: Array.from({ length: 10 }, () => Array(77).fill(0)),
                normalization: { mean: Array(76).fill(0), scale: Array(76).fill(1) },
                temperature: 1,
            },
        });
        setValidatedModels([model]);
        const prediction = predictWithAI('R_100', 'matches-differs', quotes, 2);
        expect(prediction?.type).toBe('DIGITDIFF');
        expect(prediction?.validationBrier).toBe(1.2);
    });

    it('rejects malformed market quotes instead of compressing the one-tick stream', () => {
        setValidatedModels([validRegistryModel()]);
        expect(predictWithAI('R_100', 'rise-fall', [...quotes, Number.NaN], 2)).toBeNull();
        expect(predictWithAI('R_100', 'rise-fall', [...quotes, -1], 2)).toBeNull();
    });
});
