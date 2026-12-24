import { describe, expect, it } from '@jest/globals';
import { analyzeIndependentBotContract } from '../independent-ai-bot-contract-analysis.service';
import {
    getIndependentContractValidation,
    isIndependentContractEvidenceEligible,
    observeIndependentContractTick,
    resetIndependentContractValidation,
} from '../independent-ai-contract-forward-validation.service';

describe('independent contract forward outcome monitor', () => {
    it('requires 500 settled observations and a Wilson bound above proposal break-even plus edge', () => {
        const base = { botId: 'tick-sequence' as const, symbol: 'R_100', contractKey: 'DIGITEVEN', settled: 499, hits: 499, misses: 0, hitRate: 1, lowerConfidenceBound: 0.99, status: 'COLLECTING' as const, executionAuthority: false as const };
        expect(isIndependentContractEvidenceEligible(base, 0.5)).toBe(false);
        expect(isIndependentContractEvidenceEligible({ ...base, settled: 500, status: 'OBSERVATION_ONLY' }, 0.5)).toBe(true);
        expect(isIndependentContractEvidenceEligible({ ...base, settled: 500, status: 'OBSERVATION_ONLY', lowerConfidenceBound: 0.52 }, 0.5)).toBe(false);
        expect(isIndependentContractEvidenceEligible({ ...base, settled: 500, status: 'OBSERVATION_ONLY', lowerConfidenceBound: null }, 0.5)).toBe(false);
        expect(isIndependentContractEvidenceEligible({ ...base, settled: 500, status: 'OBSERVATION_ONLY' }, 1)).toBe(false);
    });

    it('settles a frozen even/odd candidate only on a later tick', () => {
        resetIndependentContractValidation();
        const quotes = Array.from({ length: 500 }, (_, index) => 100 + (index % 2) / 50);
        const assessment = analyzeIndependentBotContract('tick-sequence', quotes, 2);
        expect(assessment.contractType).not.toBeNull();
        const contractType = assessment.contractType!;
        observeIndependentContractTick(assessment, 'R_100', 123.41, 1000, 2);
        let result = getIndependentContractValidation('tick-sequence', 'R_100', contractType);
        expect(result.settled).toBe(0);
        observeIndependentContractTick(assessment, 'R_100', contractType === 'DIGITEVEN' ? 123.42 : 123.41, 2000, 2);
        result = getIndependentContractValidation('tick-sequence', 'R_100', contractType);
        expect(result.settled).toBe(1);
        expect(result.executionAuthority).toBe(false);
        resetIndependentContractValidation();
    });

    it('settles each consecutive one-tick forecast exactly once', () => {
        resetIndependentContractValidation();
        const quotes = Array.from({ length: 500 }, (_, index) => 100 + (index % 2) / 50);
        const assessment = analyzeIndependentBotContract('tick-sequence', quotes, 2);
        const type = assessment.contractType!;
        observeIndependentContractTick(assessment, 'R_100', 123.41, 1000, 2);
        observeIndependentContractTick(assessment, 'R_100', 123.42, 2000, 2);
        observeIndependentContractTick(assessment, 'R_100', 123.43, 3000, 2);
        expect(getIndependentContractValidation('tick-sequence', 'R_100', type).settled).toBe(2);
        resetIndependentContractValidation();
    });

    it('does not settle duplicate or out-of-order tick timestamps', () => {
        resetIndependentContractValidation();
        const quotes = Array.from({ length: 500 }, (_, index) => 100 + (index % 10) / 100);
        const assessment = analyzeIndependentBotContract('tick-sequence', quotes, 2);
        const type = assessment.contractType!;
        observeIndependentContractTick(assessment, 'R_100', 123.41, 1000, 2);
        observeIndependentContractTick(assessment, 'R_100', 123.42, 1000, 2);
        expect(getIndependentContractValidation('tick-sequence', 'R_100', type).settled).toBe(0);
        resetIndependentContractValidation();
    });
});
