/**
 * Research-grade validation/adaptation primitives for the hybrid predictor.
 *
 * Clean-room TypeScript utilities inspired by established online-learning,
 * change-point, conformal/calibration and purged-validation research.
 *
 * This module is intentionally in-memory and advisory. Callers must persist
 * forecast records in an approved durable store before relying on them across
 * sessions. Nothing here authorizes execution or trains on unresolved labels.
 */

export type ForecastOutcome = 0 | 1;

export interface ForecastRecord {
    id: string;
    symbol: string;
    horizonTicks: number;
    issuedAtTick: number;
    targetTick: number;
    probabilityUp: number;
    resolvedAtTick?: number;
    outcome?: ForecastOutcome;
}

export interface CalibrationReport {
    resolved: number;
    pending: number;
    brierScore: number | null;
    logLoss: number | null;
    expectedCalibrationError: number | null;
    observedUpRate: number | null;
    meanPredictedUpProbability: number | null;
}

const clampProbability = (p: number) => Math.max(1e-6, Math.min(1 - 1e-6, p));

/**
 * Delayed-label ledger. A forecast becomes learnable only after its target
 * tick has arrived. Duplicate IDs and invalid/out-of-order resolutions reject.
 */
export class DelayedOutcomeLedger {
    private readonly records = new Map<string, ForecastRecord>();

    issue(record: ForecastRecord): boolean {
        if (!record.id || !record.symbol || this.records.has(record.id)) return false;
        if (!Number.isInteger(record.horizonTicks) || record.horizonTicks < 1) return false;
        if (!Number.isFinite(record.issuedAtTick) || !Number.isFinite(record.targetTick)) return false;
        if (record.targetTick !== record.issuedAtTick + record.horizonTicks) return false;
        if (!(record.probabilityUp > 0 && record.probabilityUp < 1)) return false;
        this.records.set(record.id, { ...record });
        return true;
    }

    resolve(id: string, observedTick: number, outcome: ForecastOutcome): boolean {
        const current = this.records.get(id);
        if (!current || current.outcome !== undefined || observedTick < current.targetTick) return false;
        if (outcome !== 0 && outcome !== 1) return false;
        this.records.set(id, { ...current, resolvedAtTick: observedTick, outcome });
        return true;
    }

    snapshot(symbol?: string): ForecastRecord[] {
        return [...this.records.values()]
            .filter(record => !symbol || record.symbol === symbol)
            .map(record => ({ ...record }));
    }

    report(symbol?: string, bins = 10): CalibrationReport {
        const all = this.snapshot(symbol);
        const resolved = all.filter((r): r is ForecastRecord & { outcome: ForecastOutcome } => r.outcome !== undefined);
        if (!resolved.length) return {
            resolved: 0, pending: all.length, brierScore: null, logLoss: null,
            expectedCalibrationError: null, observedUpRate: null,
            meanPredictedUpProbability: null,
        };
        const brier = resolved.reduce((sum, r) => sum + (r.probabilityUp - r.outcome) ** 2, 0) / resolved.length;
        const logLoss = resolved.reduce((sum, r) => {
            const p = clampProbability(r.probabilityUp);
            return sum - (r.outcome * Math.log(p) + (1 - r.outcome) * Math.log(1 - p));
        }, 0) / resolved.length;
        const count = Math.max(2, Math.floor(bins));
        let ece = 0;
        for (let i = 0; i < count; i += 1) {
            const lower = i / count;
            const upper = (i + 1) / count;
            const bucket = resolved.filter(r => r.probabilityUp >= lower
                && (i === count - 1 ? r.probabilityUp <= upper : r.probabilityUp < upper));
            if (!bucket.length) continue;
            const confidence = bucket.reduce((sum, r) => sum + r.probabilityUp, 0) / bucket.length;
            const accuracy = bucket.reduce((sum, r) => sum + r.outcome, 0) / bucket.length;
            ece += (bucket.length / resolved.length) * Math.abs(confidence - accuracy);
        }
        return {
            resolved: resolved.length, pending: all.length - resolved.length,
            brierScore: brier, logLoss, expectedCalibrationError: ece,
            observedUpRate: resolved.reduce((sum, r) => sum + r.outcome, 0) / resolved.length,
            meanPredictedUpProbability: resolved.reduce((sum, r) => sum + r.probabilityUp, 0) / resolved.length,
        };
    }
}

export interface TickFeatureVector {
    sampleSize: number;
    lastPrice: number;
    signedReturnMean: number;
    absoluteMoveMean: number;
    returnStdDev: number;
    returnSkewProxy: number;
    lagOneAutocorrelation: number | null;
    volatilityRatio: number | null;
    momentum: number;
}

/** Small deterministic feature set suitable for offline feature selection. */
export function extractTickFeatures(input: number[], shortWindow = 20, longWindow = 100): TickFeatureVector | null {
    const quotes = input.filter(v => Number.isFinite(v) && v > 0);
    if (quotes.length < Math.max(10, longWindow + 1)) return null;
    const returns = quotes.slice(1).map((v, i) => Math.log(v / quotes[i])).filter(Number.isFinite);
    const short = returns.slice(-shortWindow);
    const long = returns.slice(-longWindow);
    const avg = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
    const variance = (xs: number[], m = avg(xs)) => avg(xs.map(v => (v - m) ** 2));
    const m = avg(long);
    const sd = Math.sqrt(variance(long, m));
    const centered = long.map(v => v - m);
    const skew = sd > 0 ? avg(centered.map(v => (v / sd) ** 3)) : 0;
    const lagA = long.slice(1);
    const lagB = long.slice(0, -1);
    const ma = avg(lagA), mb = avg(lagB);
    const covariance = avg(lagA.map((v, i) => (v - ma) * (lagB[i] - mb)));
    const denominator = Math.sqrt(variance(lagA, ma) * variance(lagB, mb));
    const longVol = Math.sqrt(variance(long));
    const shortVol = Math.sqrt(variance(short));
    return {
        sampleSize: quotes.length,
        lastPrice: quotes[quotes.length - 1],
        signedReturnMean: m,
        absoluteMoveMean: avg(long.map(Math.abs)),
        returnStdDev: sd,
        returnSkewProxy: skew,
        lagOneAutocorrelation: denominator > 0 ? covariance / denominator : null,
        volatilityRatio: longVol > 0 ? shortVol / longVol : null,
        momentum: quotes[quotes.length - 1] / quotes[Math.max(0, quotes.length - 11)] - 1,
    };
}

export interface ChangePointState {
    mean: number;
    standardDeviation: number;
    cusumPositive: number;
    cusumNegative: number;
    pageHinkley: number;
    observations: number;
    changeDetected: boolean;
}

/** Dual detector: two-sided standardized CUSUM plus Page-Hinkley mean shift. */
export class OnlineChangePointDetector {
    private n = 0;
    private mean = 0;
    private m2 = 0;
    private positive = 0;
    private negative = 0;
    private cumulative = 0;
    private minimumCumulative = 0;

    constructor(
        private readonly cusumAllowance = 0.5,
        private readonly cusumThreshold = 5,
        private readonly pageHinkleyDelta = 0.005,
        private readonly pageHinkleyThreshold = 5,
    ) {}

    update(value: number): ChangePointState {
        if (!Number.isFinite(value)) return this.state(false);
        const priorMean = this.mean;
        this.n += 1;
        const delta = value - this.mean;
        this.mean += delta / this.n;
        this.m2 += delta * (value - this.mean);
        const sd = this.n > 1 ? Math.sqrt(this.m2 / (this.n - 1)) : 0;
        const scale = Math.max(sd, Math.abs(priorMean) * 1e-6, 1e-9);
        const z = (value - priorMean) / scale;
        this.positive = Math.max(0, this.positive + z - this.cusumAllowance);
        this.negative = Math.max(0, this.negative - z - this.cusumAllowance);
        this.cumulative += value - priorMean - this.pageHinkleyDelta;
        this.minimumCumulative = Math.min(this.minimumCumulative, this.cumulative);
        const ph = this.cumulative - this.minimumCumulative;
        return this.state(this.n >= 30 && (this.positive > this.cusumThreshold
            || this.negative > this.cusumThreshold || ph > this.pageHinkleyThreshold));
    }

    reset(): void {
        this.n = 0; this.mean = 0; this.m2 = 0;
        this.positive = 0; this.negative = 0;
        this.cumulative = 0; this.minimumCumulative = 0;
    }

    private state(changeDetected: boolean): ChangePointState {
        return {
            mean: this.mean,
            standardDeviation: this.n > 1 ? Math.sqrt(this.m2 / (this.n - 1)) : 0,
            cusumPositive: this.positive, cusumNegative: this.negative,
            pageHinkley: this.cumulative - this.minimumCumulative,
            observations: this.n, changeDetected,
        };
    }
}

export interface PurgedFold {
    trainStart: number;
    trainEnd: number;
    testStart: number;
    testEnd: number;
}

/**
 * Expanding walk-forward folds. Purge removes training rows whose label
 * horizon overlaps the test boundary; embargo excludes rows immediately
 * after each test window. Indices are half-open [start, end).
 */
export function createPurgedWalkForwardFolds(
    totalRows: number,
    foldCount: number,
    labelHorizon: number,
    embargoRows = 0,
): PurgedFold[] {
    if (!Number.isInteger(totalRows) || !Number.isInteger(foldCount) || foldCount < 1
        || !Number.isInteger(labelHorizon) || labelHorizon < 0
        || !Number.isInteger(embargoRows) || embargoRows < 0) return [];
    const firstTest = Math.floor(totalRows / (foldCount + 1));
    if (firstTest < 1) return [];
    const folds: PurgedFold[] = [];
    for (let i = 0; i < foldCount; i += 1) {
        const testStart = firstTest * (i + 1);
        const testEnd = i === foldCount - 1 ? totalRows : Math.min(totalRows, firstTest * (i + 2));
        const trainEnd = Math.max(0, testStart - labelHorizon);
        if (trainEnd > 0 && testEnd > testStart) {
            folds.push({ trainStart: 0, trainEnd, testStart, testEnd });
        }
    }
    // Embargo is represented by shortening subsequent fold training ranges.
    return folds.map((fold, index) => {
        if (index === 0 || embargoRows === 0) return fold;
        const prior = folds[index - 1];
        return { ...fold, trainEnd: Math.min(fold.trainEnd, Math.max(0, prior.testEnd - embargoRows)) };
    }).filter(fold => fold.trainEnd > 0);
}

export interface PayoutEvaluation {
    observations: number;
    winRate: number;
    meanPayoutMultiple: number;
    expectedReturnPerUnitStake: number;
    profitable: boolean;
}

/** Evaluate realized outcomes with actual net payout multiples, not hit rate alone. */
export function evaluatePayoutAdjustedOutcomes(
    outcomes: Array<{ won: boolean; netReturnPerUnitStake: number }>,
): PayoutEvaluation | null {
    if (!outcomes.length || outcomes.some(x => !Number.isFinite(x.netReturnPerUnitStake))) return null;
    const wins = outcomes.filter(x => x.won).length;
    const expectancy = outcomes.reduce((sum, x) => sum + x.netReturnPerUnitStake, 0) / outcomes.length;
    return {
        observations: outcomes.length,
        winRate: wins / outcomes.length,
        meanPayoutMultiple: outcomes.reduce((sum, x) => sum + x.netReturnPerUnitStake, 0) / outcomes.length,
        expectedReturnPerUnitStake: expectancy,
        profitable: expectancy > 0,
    };
}
