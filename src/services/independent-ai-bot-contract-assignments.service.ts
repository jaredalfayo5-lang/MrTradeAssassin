/**
 * Contract ownership for the 15 independent automated AI specialists.
 *
 * Each specialist is assigned exactly one Deriv contract family. This registry
 * is the source of truth for routing; a specialist must never emit a candidate
 * for a different family. It intentionally grants no execution authority.
 */
import type { IndependentBotId } from '@/services/independent-ai-bots.service';

export type IndependentContractFamily = 'RISE_FALL' | 'EVEN_ODD' | 'OVER_UNDER' | 'MATCHES_DIFFERS';
export type IndependentContractType =
    | 'CALL' | 'PUT'
    | 'DIGITEVEN' | 'DIGITODD'
    | 'DIGITOVER' | 'DIGITUNDER'
    | 'DIGITMATCH' | 'DIGITDIFF';

export type IndependentBotContractAssignment = {
    botId: IndependentBotId;
    family: IndependentContractFamily;
    allowedContractTypes: readonly IndependentContractType[];
    specialty: string;
};

export const INDEPENDENT_BOT_CONTRACT_ASSIGNMENTS: readonly IndependentBotContractAssignment[] = [
    { botId: 'trend', family: 'RISE_FALL', allowedContractTypes: ['CALL', 'PUT'], specialty: 'EMA trend persistence' },
    { botId: 'breakout', family: 'RISE_FALL', allowedContractTypes: ['CALL', 'PUT'], specialty: 'Range breakout confirmation' },
    { botId: 'reversal', family: 'RISE_FALL', allowedContractTypes: ['CALL', 'PUT'], specialty: 'Directional exhaustion and reversal' },
    { botId: 'momentum', family: 'RISE_FALL', allowedContractTypes: ['CALL', 'PUT'], specialty: 'Multi-horizon momentum' },

    { botId: 'tick-sequence', family: 'EVEN_ODD', allowedContractTypes: ['DIGITEVEN', 'DIGITODD'], specialty: 'Last-digit parity sequence analysis' },
    { botId: 'volatility-regime', family: 'EVEN_ODD', allowedContractTypes: ['DIGITEVEN', 'DIGITODD'], specialty: 'Parity stability across volatility regimes' },
    { botId: 'range-compression', family: 'EVEN_ODD', allowedContractTypes: ['DIGITEVEN', 'DIGITODD'], specialty: 'Parity distribution during compression' },
    { botId: 'stochastic-cycle', family: 'EVEN_ODD', allowedContractTypes: ['DIGITEVEN', 'DIGITODD'], specialty: 'Parity cycle and transition analysis' },

    { botId: 'mean-reversion', family: 'OVER_UNDER', allowedContractTypes: ['DIGITOVER', 'DIGITUNDER'], specialty: 'Digit distribution deviation' },
    { botId: 'support-resistance', family: 'OVER_UNDER', allowedContractTypes: ['DIGITOVER', 'DIGITUNDER'], specialty: 'Barrier-conditioned digit distribution' },
    { botId: 'cci-cycle', family: 'OVER_UNDER', allowedContractTypes: ['DIGITOVER', 'DIGITUNDER'], specialty: 'Digit frequency cycle analysis' },
    { botId: 'acceleration', family: 'OVER_UNDER', allowedContractTypes: ['DIGITOVER', 'DIGITUNDER'], specialty: 'Digit transition acceleration' },

    { botId: 'macd-momentum', family: 'MATCHES_DIFFERS', allowedContractTypes: ['DIGITMATCH', 'DIGITDIFF'], specialty: 'Target-digit frequency and deviation' },
    { botId: 'swing-structure', family: 'MATCHES_DIFFERS', allowedContractTypes: ['DIGITMATCH', 'DIGITDIFF'], specialty: 'Target-digit recurrence structure' },
    { botId: 'price-channel', family: 'MATCHES_DIFFERS', allowedContractTypes: ['DIGITMATCH', 'DIGITDIFF'], specialty: 'Target-digit distribution by price regime' },
] as const;

const byBotId = new Map(INDEPENDENT_BOT_CONTRACT_ASSIGNMENTS.map(item => [item.botId, item]));

export function getIndependentBotContractAssignment(botId: IndependentBotId): IndependentBotContractAssignment {
    const assignment = byBotId.get(botId);
    if (!assignment) throw new Error(`No contract-family assignment exists for independent bot: ${botId}`);
    return assignment;
}

export function isContractAllowedForIndependentBot(botId: IndependentBotId, contractType: string): boolean {
    return getIndependentBotContractAssignment(botId).allowedContractTypes.includes(contractType as IndependentContractType);
}

export const INDEPENDENT_BOT_CONTRACT_COUNTS = INDEPENDENT_BOT_CONTRACT_ASSIGNMENTS.reduce(
    (counts, item) => ({ ...counts, [item.family]: (counts[item.family] || 0) + 1 }),
    {} as Record<IndependentContractFamily, number>,
);
