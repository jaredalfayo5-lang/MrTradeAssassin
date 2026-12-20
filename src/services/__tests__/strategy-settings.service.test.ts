import { parseStrategySettings } from '../strategy-settings.service';

const validBackup = () => ({
    format: 'mrtradeassassin-strategy-settings',
    version: 1,
    exportedAt: '2026-12-20T10:00:00.000Z',
    riskSettings: { maxDailyLoss: 20, maxStake: 5 },
    configs: {
        'over-under': { stake: 1, minScore: 75, maxTrades: 1 },
        'even-odd': { stake: 1.5, minScore: 85, maxTrades: 2 },
        'matches-differs': { stake: 0.5, minScore: 90, maxTrades: 1 },
        'rise-fall': { stake: 2, minScore: 80, maxTrades: 3 },
    },
});

describe('strategy settings backup validation', () => {
    it('accepts a complete valid backup without changing its values', () => {
        const parsed = parseStrategySettings(validBackup());
        expect(parsed.configs['matches-differs'].minScore).toBe(90);
        expect(parsed.riskSettings.maxStake).toBe(5);
    });

    it('rejects a missing bot profile before any settings can be applied', () => {
        const backup = validBackup();
        delete (backup.configs as any)['rise-fall'];
        expect(() => parseStrategySettings(backup)).toThrow(/rise-fall/);
    });

    it('rejects missing, string, NaN and infinite numeric values', () => {
        for (const invalid of [undefined, '75', Number.NaN, Number.POSITIVE_INFINITY]) {
            const backup = validBackup();
            (backup.configs['over-under'] as any).minScore = invalid;
            expect(() => parseStrategySettings(backup)).toThrow(/finite number/);
        }
    });

    it('rejects settings outside supported stake, confidence and concurrency bounds', () => {
        const backup = validBackup();
        backup.configs['even-odd'].maxTrades = 4;
        expect(() => parseStrategySettings(backup)).toThrow(/between 1 and 3/);
    });

    it('rejects a bot stake that exceeds the backup risk cap', () => {
        const backup = validBackup();
        backup.configs['rise-fall'].stake = 6;
        expect(() => parseStrategySettings(backup)).toThrow(/exceeds/);
    });

    it('rejects unknown versions and absent risk settings', () => {
        const wrongVersion = validBackup();
        wrongVersion.version = 2;
        expect(() => parseStrategySettings(wrongVersion)).toThrow(/Unsupported/);
        const missingRisk = validBackup();
        (missingRisk as any).riskSettings = undefined;
        expect(() => parseStrategySettings(missingRisk)).toThrow(/risk settings/);
    });
});
