export type AlphaRiskSettings = {
    stopLoss: string;
    targetProfit: string;
    maxStake: string;
    maxExposure: string;
};

export const DEFAULT_ALPHA_RISK_SETTINGS: AlphaRiskSettings = {
    stopLoss: '10',
    targetProfit: '10',
    maxStake: '2',
    maxExposure: '10',
};

const positiveAmount = (value: string): number => {
    if (!value.trim()) return 0;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

/**
 * Validate the user-entered risk limits before they can be submitted to a
 * future server-authoritative risk service. This client check is advisory;
 * it is not an execution authorization boundary.
 */
export const validateAlphaRiskSettings = (settings: AlphaRiskSettings): string[] => {
    const errors: string[] = [];
    const stopLoss = positiveAmount(settings.stopLoss);
    const targetProfit = positiveAmount(settings.targetProfit);
    const maxStake = positiveAmount(settings.maxStake);
    const maxExposure = positiveAmount(settings.maxExposure);

    if (!stopLoss) errors.push('Enter a stop-loss amount greater than zero.');
    if (!targetProfit) errors.push('Enter a target-profit amount greater than zero.');
    if (!maxStake) errors.push('Enter a maximum stake greater than zero.');
    if (!maxExposure) errors.push('Enter a maximum combined exposure greater than zero.');
    if (maxStake && maxExposure && maxStake > maxExposure) {
        errors.push('Maximum stake cannot exceed maximum combined exposure.');
    }

    return errors;
};
