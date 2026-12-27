import { DEFAULT_ALPHA_RISK_SETTINGS, validateAlphaRiskSettings } from '../alpha-bot-domain';

describe('validateAlphaRiskSettings', () => {
    it('accepts the default positive limits', () => {
        expect(validateAlphaRiskSettings(DEFAULT_ALPHA_RISK_SETTINGS)).toEqual([]);
    });

    it('rejects zero, negative and empty limits', () => {
        expect(validateAlphaRiskSettings({
            stopLoss: '0',
            targetProfit: '-1',
            maxStake: '',
            maxExposure: '0',
        })).toHaveLength(4);
    });

    it('rejects a maximum stake above combined exposure', () => {
        expect(validateAlphaRiskSettings({
            stopLoss: '10',
            targetProfit: '15',
            maxStake: '12',
            maxExposure: '10',
        })).toContain('Maximum stake cannot exceed maximum combined exposure.');
    });

    it('rejects non-numeric values', () => {
        expect(validateAlphaRiskSettings({
            stopLoss: 'abc',
            targetProfit: '10',
            maxStake: '2',
            maxExposure: '10',
        })).toContain('Enter a stop-loss amount greater than zero.');
    });
});
