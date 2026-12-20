export type StrategyBotId = 'over-under' | 'even-odd' | 'matches-differs' | 'rise-fall';
export type StrategyBotSettings = { stake: number; minScore: number; maxTrades: number };
export type StrategyRiskSettings = { maxDailyLoss: number; maxStake: number };
export type StrategySettingsPayload = {
    format: 'mrtradeassassin-strategy-settings';
    version: 1;
    exportedAt?: string;
    riskSettings: StrategyRiskSettings;
    configs: Record<StrategyBotId, StrategyBotSettings>;
};

const BOT_IDS: StrategyBotId[] = ['over-under', 'even-odd', 'matches-differs', 'rise-fall'];
const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
const finiteNumber = (value: unknown, label: string): number => {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Invalid ${label}: expected a finite number.`);
    return value;
};
const bounded = (value: unknown, label: string, min: number, max: number, integer = false): number => {
    const number = finiteNumber(value, label);
    if (number < min || number > max || (integer && !Number.isInteger(number))) {
        throw new Error(`Invalid ${label}: expected ${integer ? 'an integer' : 'a number'} between ${min} and ${max}.`);
    }
    return number;
};

/** Validate the entire backup before callers mutate any bot or risk settings. */
export const parseStrategySettings = (input: unknown): StrategySettingsPayload => {
    if (!isRecord(input) || input.format !== 'mrtradeassassin-strategy-settings' || input.version !== 1) {
        throw new Error('Unsupported strategy settings file.');
    }
    if (!isRecord(input.configs) || !isRecord(input.riskSettings)) {
        throw new Error('The backup must contain all four bot profiles and risk settings.');
    }
    const riskSettings: StrategyRiskSettings = {
        maxDailyLoss: bounded(input.riskSettings.maxDailyLoss, 'daily loss limit', 1, 1000),
        maxStake: bounded(input.riskSettings.maxStake, 'maximum stake', 0.35, 100),
    };
    const configs = {} as Record<StrategyBotId, StrategyBotSettings>;
    for (const id of BOT_IDS) {
        const raw = input.configs[id];
        if (!isRecord(raw)) throw new Error(`Missing or invalid ${id} bot profile.`);
        const config: StrategyBotSettings = {
            stake: bounded(raw.stake, `${id} stake`, 0.35, 100),
            minScore: bounded(raw.minScore, `${id} minimum confidence`, 55, 95, true),
            maxTrades: bounded(raw.maxTrades, `${id} concurrent contract limit`, 1, 3, true),
        };
        if (config.stake > riskSettings.maxStake) {
            throw new Error(`${id} stake exceeds the backup's maximum stake limit.`);
        }
        configs[id] = config;
    }
    return {
        format: 'mrtradeassassin-strategy-settings',
        version: 1,
        ...(typeof input.exportedAt === 'string' ? { exportedAt: input.exportedAt } : {}),
        riskSettings,
        configs,
    };
};
