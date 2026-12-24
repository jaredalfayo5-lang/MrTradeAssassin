/** Creates a strictly increasing local timestamp for each received market tick. */
export function createMonotonicTickClock(now: () => number = Date.now): () => number {
    let last = 0;
    return () => {
        last = Math.max(now(), last + 1);
        return last;
    };
}
