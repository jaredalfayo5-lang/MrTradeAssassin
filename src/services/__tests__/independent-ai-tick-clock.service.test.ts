import { describe, expect, it } from '@jest/globals';
import { createMonotonicTickClock } from '../independent-ai-tick-clock.service';

describe('monotonic market tick receive clock', () => {
    it('preserves distinct ticks that share the same source-second timestamp', () => {
        const clock = createMonotonicTickClock(() => 1_800_000_000_000);
        expect([clock(), clock(), clock()]).toEqual([
            1_800_000_000_000,
            1_800_000_000_001,
            1_800_000_000_002,
        ]);
    });

    it('tracks real-time progression while remaining strictly increasing', () => {
        const values = [100, 100, 102, 101];
        const clock = createMonotonicTickClock(() => values.shift() ?? 101);
        expect([clock(), clock(), clock(), clock()]).toEqual([100, 101, 102, 103]);
    });
});
