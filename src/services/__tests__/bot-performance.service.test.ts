import { compareBotPerformance, PERFORMANCE_MIN_SAMPLE } from '../bot-performance.service';
const trade = (botId: 'over-under'|'even-odd'|'matches-differs'|'rise-fall', status: 'WON'|'LOST'|'OPEN', profit: number, settledAt: number) => ({botId,status,profit,settledAt});
describe('bot performance comparison', () => {
  it('requires a minimum settled sample before marking metrics ready', () => {
    expect(compareBotPerformance([trade('over-under','WON',1,1)])[0].sampleReady).toBe(false);
    expect(PERFORMANCE_MIN_SAMPLE).toBe(10);
  });
  it('calculates settled results, average profit and chronological worst loss streak', () => {
    const records = [trade('even-odd','WON',0.8,1),trade('even-odd','LOST',-1,2),trade('even-odd','LOST',-1,3),
      ...Array.from({length:7},(_,i)=>trade('even-odd','WON',0.8,i+4)),trade('even-odd','OPEN',5,20)];
    const m = compareBotPerformance(records)[1];
    expect(m.trades).toBe(10); expect(m.wins).toBe(8); expect(m.losses).toBe(2);
    expect(m.worstLossStreak).toBe(2); expect(m.sampleReady).toBe(true);
    expect(m.netProfit).toBeCloseTo(4.4); expect(m.averageProfit).toBeCloseTo(0.44);
  });
  it('ignores unresolved and malformed outcomes', () => {
    const m = compareBotPerformance([trade('rise-fall','WON',Number.NaN,1),trade('rise-fall','OPEN',5,2)])[3];
    expect(m.trades).toBe(0); expect(m.netProfit).toBe(0); expect(m.sampleReady).toBe(false);
  });
  it('uses the default threshold when the requested threshold is invalid', () => {
    expect(compareBotPerformance([],0).every(m=>!m.sampleReady)).toBe(true);
  });
});
