/**
 * Single prediction entry point for every MrTradeAssassin analysis module.
 * All consumers must use this interface rather than implementing their own
 * contract prediction or signal-ranking model.
 */
export { predictWithAI } from '@/pages/assassin-super-bots/ai-prediction';
export type { AIBotId, AIPrediction } from '@/pages/assassin-super-bots/ai-prediction';
