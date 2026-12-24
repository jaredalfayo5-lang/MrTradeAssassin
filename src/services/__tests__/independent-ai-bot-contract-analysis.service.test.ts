import { describe, expect, it } from '@jest/globals';
import {
    analyzeIndependentBotContract,
    extractDerivLastDigits,
    isAssessmentContractFamilyValid,
} from '../independent-ai-bot-contract-analysis.service';
import { INDEPENDENT_BOT_CONTRACT_ASSIGNMENTS } from '../independent-ai-bot-contract-assignments.service';

describe('contract-specific independent bot analysis', () => {
    const quotes = Array.from({ length: 6000 }, (_, index) => 100 + ((index % 10) / 100));

    it('extracts the final displayed decimal digit using market precision', () => {
        expect(extractDerivLastDigits([123.41, 123.42, 123.49], 2)).toEqual([1, 2, 9]);
    });

    it('returns a family-correct assessment for every assigned specialist', () => {
        for (const assignment of INDEPENDENT_BOT_CONTRACT_ASSIGNMENTS) {
            const result = analyzeIndependentBotContract(assignment.botId, quotes, 2);
            expect(result.family).toBe(assignment.family);
            expect(result.status).toBe('READY');
            expect(result.signalAuthority).toBe(false);
            expect(isAssessmentContractFamilyValid(result)).toBe(true);
            if (result.contractType) expect(assignment.allowedContractTypes).toContain(result.contractType);
        }
    });

    it('uses different evidence gates across the four parity specialists', () => {
        const alternating = Array.from({ length: 600 }, (_, index) => 100 + (index % 2) / 100);
        const sequence = analyzeIndependentBotContract('tick-sequence', alternating, 2);
        const volatility = analyzeIndependentBotContract('volatility-regime', alternating, 2);
        const compression = analyzeIndependentBotContract('range-compression', alternating, 2);
        const stochastic = analyzeIndependentBotContract('stochastic-cycle', alternating, 2);
        expect(sequence.contractType).toBeNull();
        expect(volatility.contractType).toBeNull();
        expect(compression.contractType).toBeNull();
        expect(stochastic.contractType).not.toBeNull();
        for (const assessment of [sequence, volatility, compression, stochastic]) {
            expect(assessment.family).toBe('EVEN_ODD');
            expect(assessment.signalAuthority).toBe(false);
        }
    });

    it('keeps digit specialists on their assigned contract family', () => {
        expect(analyzeIndependentBotContract('tick-sequence', quotes, 2).family).toBe('EVEN_ODD');
        expect(analyzeIndependentBotContract('mean-reversion', quotes, 2).family).toBe('OVER_UNDER');
        expect(analyzeIndependentBotContract('macd-momentum', quotes, 2).family).toBe('MATCHES_DIFFERS');
        expect(analyzeIndependentBotContract('trend', quotes, 2).family).toBe('RISE_FALL');
    });
    it('uses distinct temporal structures for the three Matches/Differs specialists', () => {
        const sequence = Array.from({ length: 1000 }, (_, index) => {
            if (index < 800) return 100 + ((index % 10) / 100);
            return 100 + ((index % 5) / 100);
        });
        const momentum = analyzeIndependentBotContract('macd-momentum', sequence, 2);
        const swing = analyzeIndependentBotContract('swing-structure', sequence, 2);
        const channel = analyzeIndependentBotContract('price-channel', sequence, 2);
        expect(momentum.metrics).toHaveProperty('priorTargetCount');
        expect(momentum.metrics).toHaveProperty('recentTargetCount');
        expect(swing.metrics).toHaveProperty('strategyMetric');
        expect(channel.metrics).toHaveProperty('strategyMetric');
        for (const assessment of [momentum, swing, channel]) {
            expect(assessment.family).toBe('MATCHES_DIFFERS');
            expect(assessment.signalAuthority).toBe(false);
        }
    });

    it('gives the acceleration specialist a temporal digit-shift gate', () => {
        const risingDigits = [
            ...Array.from({ length: 900 }, (_, index) => 100 + (index % 10) / 100),
            ...Array.from({ length: 100 }, () => 100.09),
        ];
        const result = analyzeIndependentBotContract('acceleration', risingDigits, 2);
        expect(result.metrics).toHaveProperty('digitMeanAcceleration');
        expect(result.metrics.digitMeanAcceleration).toBeGreaterThan(0.35);
        expect(result.contractType).toBe('DIGITOVER');
        expect(result.barrier).toBe('4');
        expect(result.signalAuthority).toBe(false);
    });

    it('uses distinct contract-analysis evidence for each rise/fall specialist', () => {
        const trend = analyzeIndependentBotContract('trend', quotes, 2);
        const breakout = analyzeIndependentBotContract('breakout', quotes, 2);
        const reversal = analyzeIndependentBotContract('reversal', quotes, 2);
        const momentum = analyzeIndependentBotContract('momentum', quotes, 2);
        expect(trend.metrics).toHaveProperty('emaFast');
        expect(breakout.metrics).toHaveProperty('priorRangeHigh');
        expect(reversal.metrics).toHaveProperty('priorDirectionalPressure');
        expect(momentum.metrics).toHaveProperty('compositeMomentum');
        expect(new Set([trend.explanation, breakout.explanation, reversal.explanation, momentum.explanation]).size).toBe(4);
        for (const assessment of [trend, breakout, reversal, momentum]) {
            expect(assessment.family).toBe('RISE_FALL');
            expect(assessment.signalAuthority).toBe(false);
        }
    });


    it('withholds a digit contract assessment until enough ticks are available', () => {
        const result = analyzeIndependentBotContract('tick-sequence', quotes.slice(0, 499), 2);
        expect(result.status).toBe('WARMING_UP');
        expect(result.contractType).toBeNull();
        expect(result.signalAuthority).toBe(false);
    });

    it('selects DIFFERS when the target digit is historically less frequent than non-matches', () => {
        const result = analyzeIndependentBotContract('macd-momentum', quotes, 2);
        expect(result.contractType).toBe('DIGITDIFF');
        expect(result.empiricalFrequency).toBeCloseTo(0.9, 5);
        expect(result.signalAuthority).toBe(false);
    });

    it('uses the valid zero barrier for DIGITOVER when appropriate', () => {
        const allNines = Array.from({ length: 6000 }, () => 100.09);
        const result = analyzeIndependentBotContract('support-resistance', allNines, 2);
        expect(result.contractType).toBeNull();
        expect(result.barrier).toBeUndefined();
        expect(result.empiricalFrequency).toBeNull();
    });

    it('keeps DIGITUNDER candidates within the valid one-to-nine barrier range', () => {
        const allZeros = Array.from({ length: 6000 }, () => 100.00);
        const result = analyzeIndependentBotContract('support-resistance', allZeros, 2);
        expect(result.contractType).toBeNull();
        expect(result.barrier).toBeUndefined();
        expect(result.empiricalFrequency).toBeNull();
    });

    it('withholds mean-reversion and support/resistance candidates without temporal deviation', () => {
        const stable = Array.from({ length: 1000 }, (_, index) => 100 + ((index % 10) / 100));
        const meanReversion = analyzeIndependentBotContract('mean-reversion', stable, 2);
        const supportResistance = analyzeIndependentBotContract('support-resistance', stable, 2);
        expect(meanReversion.contractType).toBeNull();
        expect(supportResistance.contractType).toBeNull();
        expect(meanReversion.signalAuthority).toBe(false);
        expect(supportResistance.signalAuthority).toBe(false);
    });

    it('nominates mean-reversion and CCI candidates only outside their neutral bands', () => {
        const highRecent = [
            ...Array.from({ length: 900 }, (_, index) => 100 + ((index % 10) / 100)),
            ...Array.from({ length: 100 }, () => 100.09),
        ];
        const lowRecent = [
            ...Array.from({ length: 900 }, (_, index) => 100 + ((index % 10) / 100)),
            ...Array.from({ length: 100 }, () => 100.00),
        ];
        const meanReversionHigh = analyzeIndependentBotContract('mean-reversion', highRecent, 2);
        const cciHigh = analyzeIndependentBotContract('cci-cycle', highRecent, 2);
        const meanReversionLow = analyzeIndependentBotContract('mean-reversion', lowRecent, 2);
        const cciLow = analyzeIndependentBotContract('cci-cycle', lowRecent, 2);
        expect(meanReversionHigh.contractType).toBe('DIGITUNDER');
        expect(meanReversionHigh.barrier).toBe('6');
        expect(cciHigh.contractType).toBe('DIGITUNDER');
        expect(meanReversionLow.contractType).toBe('DIGITOVER');
        expect(meanReversionLow.barrier).toBe('3');
        expect(cciLow.contractType).toBe('DIGITOVER');
        for (const assessment of [meanReversionHigh, cciHigh, meanReversionLow, cciLow]) {
            expect(assessment.signalAuthority).toBe(false);
            if (assessment.botId === 'cci-cycle') {
                expect(assessment.metrics).toHaveProperty('oscillatorDeviation');
            } else {
                expect(assessment.metrics).toHaveProperty('meanDeviation');
            }
        }
    });

    it('requires a recent-versus-baseline barrier shift for support/resistance', () => {
        const shifted = [
            ...Array.from({ length: 900 }, (_, index) => 100 + ((index % 10) / 100)),
            ...Array.from({ length: 100 }, () => 100.09),
        ];
        const result = analyzeIndependentBotContract('support-resistance', shifted, 2);
        expect(result.contractType).not.toBeNull();
        expect(result.metrics).toHaveProperty('eventFrequencyShift');
        expect(Math.abs(result.metrics.eventFrequencyShift ?? 0)).toBeGreaterThanOrEqual(0.12);
        expect(result.signalAuthority).toBe(false);
    });

    it('never grants execution authority from historical frequencies', () => {
        const result = analyzeIndependentBotContract('support-resistance', quotes, 2);
        expect(result.contractType).toBeNull();
        expect(result.empiricalFrequency).toBeNull();
        expect(result.signalAuthority).toBe(false);
    });
});
