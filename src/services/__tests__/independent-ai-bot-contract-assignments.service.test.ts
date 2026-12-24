import { describe, expect, it } from '@jest/globals';
import {
    INDEPENDENT_BOT_CONTRACT_ASSIGNMENTS,
    INDEPENDENT_BOT_CONTRACT_COUNTS,
    getIndependentBotContractAssignment,
    isContractAllowedForIndependentBot,
} from '../independent-ai-bot-contract-assignments.service';

describe('independent AI bot contract ownership', () => {
    it('assigns all 15 specialists exactly once', () => {
        expect(INDEPENDENT_BOT_CONTRACT_ASSIGNMENTS).toHaveLength(15);
        expect(new Set(INDEPENDENT_BOT_CONTRACT_ASSIGNMENTS.map(item => item.botId)).size).toBe(15);
    });

    it('distributes bots across the four contract families as 4 / 4 / 4 / 3', () => {
        expect(INDEPENDENT_BOT_CONTRACT_COUNTS).toEqual({
            RISE_FALL: 4,
            EVEN_ODD: 4,
            OVER_UNDER: 4,
            MATCHES_DIFFERS: 3,
        });
    });

    it('restricts every specialist to its assigned Deriv contract types', () => {
        for (const assignment of INDEPENDENT_BOT_CONTRACT_ASSIGNMENTS) {
            for (const contractType of assignment.allowedContractTypes) {
                expect(isContractAllowedForIndependentBot(assignment.botId, contractType)).toBe(true);
            }
            const otherTypes = ['CALL', 'PUT', 'DIGITEVEN', 'DIGITODD', 'DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF']
                .filter(type => !assignment.allowedContractTypes.includes(type as any));
            for (const contractType of otherTypes) {
                expect(isContractAllowedForIndependentBot(assignment.botId, contractType)).toBe(false);
            }
        }
    });

    it('returns the unique assigned family for each specialist', () => {
        expect(getIndependentBotContractAssignment('trend').family).toBe('RISE_FALL');
        expect(getIndependentBotContractAssignment('tick-sequence').family).toBe('EVEN_ODD');
        expect(getIndependentBotContractAssignment('mean-reversion').family).toBe('OVER_UNDER');
        expect(getIndependentBotContractAssignment('macd-momentum').family).toBe('MATCHES_DIFFERS');
    });
});
