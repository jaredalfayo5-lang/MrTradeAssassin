export type PerformanceTrade = {
  botId: 'over-under' | 'even-odd' | 'matches-differs' | 'rise-fall';
  status: string;
  profit?: number;
  settledAt?: number;
  purchasedAt?: number;
};
export type BotPerformanceMetric = {
  botId: PerformanceTrade['botId']; trades: number; wins: number; losses: number;
  winRate: number; netProfit: number; averageProfit: number; worstLossStreak: number; sampleReady: boolean;
};
export const PERFORMANCE_MIN_SAMPLE = 10;

/** Descriptive metrics for account-filtered, settled trades only. */
export const compareBotPerformance = (trades: PerformanceTrade[], minimumSample = PERFORMANCE_MIN_SAMPLE): BotPerformanceMetric[] => {
  const ids: PerformanceTrade['botId'][] = ['over-under', 'even-odd', 'matches-differs', 'rise-fall'];
  const threshold = Number.isInteger(minimumSample) && minimumSample > 0 ? minimumSample : PERFORMANCE_MIN_SAMPLE;
  return ids.map(botId => {
    const records = trades.filter(t => t.botId === botId && (t.status === 'WON' || t.status === 'LOST') && Number.isFinite(Number(t.profit)))
      .slice().sort((a,b) => Number(a.settledAt || a.purchasedAt || 0) - Number(b.settledAt || b.purchasedAt || 0));
    const wins = records.filter(t => t.status === 'WON').length;
    const losses = records.length - wins;
    let streak = 0, worstLossStreak = 0;
    records.forEach(t => { streak = t.status === 'LOST' ? streak + 1 : 0; worstLossStreak = Math.max(worstLossStreak, streak); });
    const netProfit = records.reduce((sum,t) => sum + Number(t.profit), 0);
    return { botId, trades: records.length, wins, losses, winRate: records.length ? wins / records.length * 100 : 0,
      netProfit, averageProfit: records.length ? netProfit / records.length : 0, worstLossStreak, sampleReady: records.length >= threshold };
  });
};
