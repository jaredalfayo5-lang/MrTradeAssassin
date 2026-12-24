import { analyzeIndependentAIBots } from '../independent-ai-bots.service';
import { getIndependentAIPerformance, recordIndependentAIPerformance, resetIndependentAIPerformanceForTests } from '../independent-ai-performance.service';

describe('independent AI observed-bias performance', () => {
    beforeEach(() => resetIndependentAIPerformanceForTests());

    it('records directional alignment only after the configured forward horizon', () => {
        const start = 1_000_000;
        const quotes = Array.from({ length: 5000 }, (_, index) => 100 + index * 0.001);
        const analyses = analyzeIndependentAIBots('R_100', quotes, start, start);
        const trend = analyses.find(item => item.id === 'trend')!;
        const directional = [{ ...trend, status: 'READY' as const, bias: 'UP' as const }];
        recordIndependentAIPerformance(directional, 105, start, start);
        expect(getIndependentAIPerformance('trend')[0].observations).toBe(0);
        recordIndependentAIPerformance(directional, 106, start + 1_000, start + 1_000);
        expect(getIndependentAIPerformance('trend')[0].observations).toBe(1);
        expect(getIndependentAIPerformance('trend')[0].aligned).toBe(1);
    });

    it('ignores duplicate and out-of-order ticks', () => {
        const start = 2_000_000;
        const quotes = Array.from({ length: 5000 }, (_, index) => 100 + index * 0.001);
        const trend = analyzeIndependentAIBots('R_100', quotes, start, start).find(item => item.id === 'trend')!;
        const directional = [{ ...trend, status: 'READY' as const, bias: 'UP' as const }];
        recordIndependentAIPerformance(directional, 105, start, start);
        recordIndependentAIPerformance(directional, 106, start, start + 2_000);
        expect(getIndependentAIPerformance('trend')[0].observations).toBe(0);
    });

    it('does not count flat outcomes as directional observations', () => {
        const start = 3_000_000;
        const quotes = Array.from({ length: 5000 }, (_, index) => 100 + index * 0.001);
        const trend = analyzeIndependentAIBots('R_100', quotes, start, start).find(item => item.id === 'trend')!;
        const directional = [{ ...trend, status: 'READY' as const, bias: 'UP' as const }];
        recordIndependentAIPerformance(directional, 105, start, start);
        recordIndependentAIPerformance(directional, 105, start + 1_000, start + 1_000);
        expect(getIndependentAIPerformance('trend')[0].observations).toBe(0);
        expect(getIndependentAIPerformance('trend')[0].flat).toBe(1);
    });
});
