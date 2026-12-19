// Adaptive Digit Regime Engine
// -----------------------------------------------------------------------------
// Deriv re-seeds / re-weights its synthetic digit generator continuously, so a
// static statistical model decays fast. This engine studies the *live* digit
// distribution on a rolling per-minute basis and detects the moment the
// distribution changes (a "regime shift"), then instantly re-bases every metric
// on the new regime instead of averaging across the break.
//
// Everything here is pure math on the digit stream — no network, no state
// outside the buffer, so it can be attached to any market instance.

export type RegimeState = 'uniform' | 'skewed' | 'shifting' | 'trending';
export type Stance = 'strong-entry' | 'entry' | 'observe' | 'stand-aside';

export interface DigitStat {
  digit: number;
  count: number;
  share: number; // 0-1
  expected: number; // 0-1 (0.10 for uniform)
  zScore: number; // deviation from uniform in std devs
  temperature: 'hot' | 'warm' | 'neutral' | 'cool' | 'cold';
}

export interface BiasStat {
  label: string;
  side: string;
  share: number; // 0-1 of the leading side
  zScore: number;
  pValue: number;
  significant: boolean;
}

export interface AdaptiveReport {
  /** Ticks used for the current (adaptive) analysis window. */
  windowSize: number;
  /** Ticks observed in the last 60 seconds. */
  ticksPerMinute: number;
  /** Seconds since the last detected distribution shift. */
  regimeAgeSec: number;
  regime: RegimeState;
  /** 0-100 — how far the live distribution is from uniform random. */
  distributionStress: number;
  /** 0-100 — how fast the distribution is currently changing. */
  driftIndex: number;
  /** 0-1 Shannon entropy normalised (1 = perfectly random). */
  entropy: number;
  /** Chi-square statistic of the window vs uniform (9 dof). */
  chiSquare: number;
  /** KL divergence current minute vs previous minute (nats). */
  klDivergence: number;
  digits: DigitStat[];
  parity: BiasStat;
  range: BiasStat;
  hottest: DigitStat | null;
  coldest: DigitStat | null;
  /** How reliable the current edge is, 0-100. */
  adaptiveConfidence: number;
  stance: Stance;
  /** Human-readable technical read-out of the current algorithm behaviour. */
  notes: string[];
  /** Multiplier the prediction engine applies to raw confidences. */
  confidenceMultiplier: number;
  /** Contract families currently favoured by the live distribution. */
  favoured: string[];
  /** Contract families to avoid right now. */
  avoid: string[];
}

interface Sample {
  digit: number;
  ts: number;
}

const MAX_SAMPLES = 900;
const MIN_WINDOW = 40;
const MAX_WINDOW = 240;
const CHI_SHIFT_THRESHOLD = 21.7; // p ~= 0.01 at 9 dof
const KL_SHIFT_THRESHOLD = 0.22;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Two-sided normal tail approximation (Abramowitz-Stegun 7.1.26). */
const normalTwoSidedP = (z: number): number => {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-x * x);
  return clamp(1 - y, 0, 1);
};

const counts10 = (digits: number[]): number[] => {
  const c = new Array(10).fill(0);
  digits.forEach((d) => {
    if (d >= 0 && d <= 9) c[d]++;
  });
  return c;
};

const chiSquareUniform = (digits: number[]): number => {
  const n = digits.length;
  if (n < 10) return 0;
  const exp = n / 10;
  return counts10(digits).reduce((acc, c) => acc + (c - exp) ** 2 / exp, 0);
};

const normalisedEntropy = (digits: number[]): number => {
  const n = digits.length;
  if (!n) return 1;
  const c = counts10(digits);
  let h = 0;
  c.forEach((k) => {
    if (k > 0) {
      const p = k / n;
      h -= p * Math.log(p);
    }
  });
  return clamp(h / Math.log(10), 0, 1);
};

/** KL(P || Q) with Laplace smoothing so empty buckets stay finite. */
const klDivergence = (a: number[], b: number[]): number => {
  if (a.length < 10 || b.length < 10) return 0;
  const ca = counts10(a).map((c) => (c + 0.5) / (a.length + 5));
  const cb = counts10(b).map((c) => (c + 0.5) / (b.length + 5));
  let kl = 0;
  for (let i = 0; i < 10; i++) kl += ca[i] * Math.log(ca[i] / cb[i]);
  return Math.max(0, kl);
};

const binomialBias = (
  label: string,
  hits: number,
  total: number,
  hiSide: string,
  loSide: string,
): BiasStat => {
  if (!total) {
    return { label, side: hiSide, share: 0.5, zScore: 0, pValue: 1, significant: false };
  }
  const share = hits / total;
  const z = (hits - total / 2) / (Math.sqrt(total) / 2);
  const leading = share >= 0.5;
  const p = normalTwoSidedP(z);
  return {
    label,
    side: leading ? hiSide : loSide,
    share: leading ? share : 1 - share,
    zScore: Math.abs(z),
    pValue: p,
    significant: Math.abs(z) >= 2 && total >= 30,
  };
};

const temperatureOf = (z: number): DigitStat['temperature'] => {
  if (z >= 2) return 'hot';
  if (z >= 1) return 'warm';
  if (z <= -2) return 'cold';
  if (z <= -1) return 'cool';
  return 'neutral';
};

export class AdaptiveDigitEngine {
  private samples: Sample[] = [];
  private lastShiftTs = Date.now();
  private window = 120;
  private lastMinuteSignature: number[] | null = null;

  reset() {
    this.samples = [];
    this.lastShiftTs = Date.now();
    this.window = 120;
    this.lastMinuteSignature = null;
  }

  ingest(digit: number, epochSeconds?: number) {
    const ts = epochSeconds ? epochSeconds * 1000 : Date.now();
    this.samples.push({ digit, ts });
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
  }

  /** Feed a plain digit buffer (used by the multi-market scanner). */
  ingestBuffer(digits: number[]) {
    const now = Date.now();
    this.samples = digits.slice(-MAX_SAMPLES).map((digit, i, arr) => ({
      digit,
      ts: now - (arr.length - 1 - i) * 1000,
    }));
  }

  private digitsInLastMs(ms: number): number[] {
    const cutoff = Date.now() - ms;
    return this.samples.filter((s) => s.ts >= cutoff).map((s) => s.digit);
  }

  analyze(): AdaptiveReport {
    const all = this.samples.map((s) => s.digit);
    const now = Date.now();

    const lastMinute = this.digitsInLastMs(60_000);
    const prevMinute = this.samples
      .filter((s) => s.ts < now - 60_000 && s.ts >= now - 120_000)
      .map((s) => s.digit);

    // --- Drift / regime-shift detection (minute vs minute) --------------------
    const kl = klDivergence(lastMinute, prevMinute);
    const minuteChi = chiSquareUniform(lastMinute);
    const shifted = kl >= KL_SHIFT_THRESHOLD || minuteChi >= CHI_SHIFT_THRESHOLD * 1.4;

    if (shifted && lastMinute.length >= 25) {
      // Distribution broke — restart the clock and shrink the analysis window so
      // the engine re-bases on post-shift behaviour immediately.
      if (now - this.lastShiftTs > 20_000) this.lastShiftTs = now;
      this.window = MIN_WINDOW;
    } else {
      // Stable: grow the window slowly to sharpen the statistics.
      this.window = clamp(this.window + 4, MIN_WINDOW, MAX_WINDOW);
    }

    const win = all.slice(-this.window);
    const n = win.length;
    const regimeAgeSec = Math.round((now - this.lastShiftTs) / 1000);

    // --- Distribution statistics ---------------------------------------------
    const c = counts10(win);
    const expShare = 0.1;
    const sd = n ? Math.sqrt((expShare * (1 - expShare)) / n) : 1;
    const digits: DigitStat[] = c.map((count, digit) => {
      const share = n ? count / n : 0;
      const z = sd ? (share - expShare) / sd : 0;
      return { digit, count, share, expected: expShare, zScore: z, temperature: temperatureOf(z) };
    });

    const sortedByZ = [...digits].sort((a, b) => b.zScore - a.zScore);
    const hottest = n >= MIN_WINDOW ? sortedByZ[0] : null;
    const coldest = n >= MIN_WINDOW ? sortedByZ[sortedByZ.length - 1] : null;

    const chi = chiSquareUniform(win);
    const entropy = normalisedEntropy(win);

    const evens = win.filter((d) => d % 2 === 0).length;
    const overs = win.filter((d) => d > 4).length;
    const parity = binomialBias('Parity', evens, n, 'EVEN', 'ODD');
    const range = binomialBias('Range', overs, n, 'OVER', 'UNDER');

    const distributionStress = clamp(Math.round((chi / 40) * 100), 0, 100);
    const driftIndex = clamp(Math.round((kl / 0.45) * 100), 0, 100);

    // --- Regime classification -----------------------------------------------
    let regime: RegimeState = 'uniform';
    if (driftIndex >= 55) regime = 'shifting';
    else if (parity.significant || range.significant) regime = 'trending';
    else if (distributionStress >= 45) regime = 'skewed';

    // --- Adaptive confidence --------------------------------------------------
    const dataQuality = clamp(n / MAX_WINDOW, 0, 1);
    const maturity = clamp(regimeAgeSec / 90, 0, 1); // an edge needs time to prove itself
    const stability = 1 - driftIndex / 100;
    const edge = clamp(Math.max(parity.zScore, range.zScore, Math.abs(hottest?.zScore ?? 0)) / 4, 0, 1);
    const adaptiveConfidence = Math.round(
      clamp((0.3 * dataQuality + 0.2 * maturity + 0.25 * stability + 0.25 * edge) * 100, 0, 100),
    );

    const confidenceMultiplier = clamp(
      0.55 + 0.25 * stability + 0.12 * maturity + 0.18 * edge + 0.1 * dataQuality,
      0.5,
      1.15,
    );

    let stance: Stance = 'observe';
    if (n < MIN_WINDOW) stance = 'observe';
    else if (regime === 'shifting') stance = 'stand-aside';
    else if (adaptiveConfidence >= 72 && edge >= 0.5) stance = 'strong-entry';
    else if (adaptiveConfidence >= 58) stance = 'entry';
    else if (adaptiveConfidence < 38) stance = 'stand-aside';

    // --- Contract-family guidance --------------------------------------------
    const favoured: string[] = [];
    const avoid: string[] = [];
    if (parity.significant) favoured.push(parity.side);
    else avoid.push('EVEN/ODD');
    if (range.significant) favoured.push(range.side);
    else avoid.push('OVER/UNDER');
    if (hottest && hottest.zScore >= 2.2) favoured.push(`MATCHES ${hottest.digit}`);
    if (coldest && coldest.zScore <= -2.2) favoured.push(`DIFFERS ${coldest.digit}`);
    if (regime === 'shifting') {
      avoid.length = 0;
      favoured.length = 0;
      avoid.push('All digit contracts (algorithm re-seeding)');
    }

    // --- Technical read-out ---------------------------------------------------
    const notes: string[] = [];
    notes.push(
      `Adaptive window locked to last ${n} ticks (${this.window} target) — ${lastMinute.length} ticks in the last 60s.`,
    );
    notes.push(
      `Chi-square vs uniform: ${chi.toFixed(1)} (9 dof, critical 16.9 @95%) — ${
        chi >= 16.9 ? 'distribution is non-uniform, an exploitable skew exists' : 'distribution is statistically uniform, no digit edge'
      }.`,
    );
    notes.push(
      `Minute-over-minute KL divergence ${kl.toFixed(3)} nats — ${
        kl >= KL_SHIFT_THRESHOLD
          ? 'the generator re-weighted within this minute, prior stats are stale'
          : 'weights are holding, prior stats remain valid'
      }.`,
    );
    notes.push(
      `Normalised entropy ${entropy.toFixed(3)} — ${
        entropy > 0.985 ? 'near-maximum randomness' : entropy > 0.96 ? 'mild concentration' : 'strong concentration on a digit subset'
      }.`,
    );
    if (parity.significant) {
      notes.push(
        `${parity.side} bias at ${(parity.share * 100).toFixed(1)}% (z=${parity.zScore.toFixed(2)}, p=${parity.pValue.toFixed(3)}) — statistically significant.`,
      );
    }
    if (range.significant) {
      notes.push(
        `${range.side} bias at ${(range.share * 100).toFixed(1)}% (z=${range.zScore.toFixed(2)}, p=${range.pValue.toFixed(3)}) — statistically significant.`,
      );
    }
    if (hottest && hottest.zScore >= 2) {
      notes.push(
        `Digit ${hottest.digit} over-printing at ${(hottest.share * 100).toFixed(1)}% (z=${hottest.zScore.toFixed(2)}) vs 10% expected.`,
      );
    }
    if (coldest && coldest.zScore <= -2) {
      notes.push(
        `Digit ${coldest.digit} suppressed at ${(coldest.share * 100).toFixed(1)}% (z=${coldest.zScore.toFixed(2)}) — DIFFERS candidate.`,
      );
    }
    notes.push(
      regime === 'shifting'
        ? 'Regime shift in progress — engine has reset its baseline and is re-learning; stand aside until it settles.'
        : `Current regime has held for ${regimeAgeSec}s.`,
    );

    this.lastMinuteSignature = counts10(lastMinute);

    return {
      windowSize: n,
      ticksPerMinute: lastMinute.length,
      regimeAgeSec,
      regime,
      distributionStress,
      driftIndex,
      entropy,
      chiSquare: chi,
      klDivergence: kl,
      digits,
      parity,
      range,
      hottest,
      coldest,
      adaptiveConfidence,
      stance,
      notes,
      confidenceMultiplier,
      favoured,
      avoid,
    };
  }

  getLastMinuteSignature(): number[] | null {
    return this.lastMinuteSignature;
  }
}
