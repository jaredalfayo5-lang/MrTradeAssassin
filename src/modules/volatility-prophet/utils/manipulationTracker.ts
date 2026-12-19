// Manipulation Tracker
// Detects suspicious / anomalous behavior in the digit stream that may indicate
// the market is acting against typical pattern-based predictions (anti-pattern flips,
// distribution drift, abnormal entropy, suspicious streaks).

export type ManipulationLevel = 'normal' | 'suspicious' | 'high' | 'critical';

export interface ManipulationSignal {
  id: string;
  label: string;
  description: string;
  severity: 'low' | 'medium' | 'high';
  score: number; // 0-100
}

export type DominantBiasType = 'EVEN' | 'ODD' | 'OVER' | 'UNDER' | 'NEUTRAL';

export interface DominantBias {
  type: DominantBiasType;
  strength: number; // 0-100, how strong the bias is
  confidence: number; // 0-100, agreement across multiple time windows
  contract: string; // Recommended Deriv contract type label
  reason: string;
  momentum: 'rising' | 'steady' | 'fading';
  windowStats: {
    short: number;  // last 10 ticks ratio
    mid: number;    // last 25 ticks ratio
    long: number;   // last 50 ticks ratio
  };
}

export interface ManipulationReport {
  level: ManipulationLevel;
  score: number; // 0-100 overall manipulation score
  signals: ManipulationSignal[];
  recommendation: string;
  dominantBias: DominantBias;
  lastUpdated: Date;
}

export class ManipulationTracker {
  // Tracks the outcome of each "expected" prediction window (whether the stream
  // moved AGAINST the dominant short-term bias).
  private antiBiasFlips = 0;
  private totalChecks = 0;

  reset() {
    this.antiBiasFlips = 0;
    this.totalChecks = 0;
  }

  analyze(digits: number[]): ManipulationReport {
    const signals: ManipulationSignal[] = [];

    if (digits.length < 30) {
      return {
        level: 'normal',
        score: 0,
        signals: [
          {
            id: 'insufficient',
            label: 'Collecting data',
            description: 'Need at least 30 ticks to evaluate manipulation signals.',
            severity: 'low',
            score: 0,
          },
        ],
        recommendation: 'Wait for more ticks before trading.',
        dominantBias: {
          type: 'NEUTRAL',
          strength: 0,
          confidence: 0,
          contract: 'Wait',
          reason: 'Insufficient data to determine dominant bias.',
          momentum: 'steady',
          windowStats: { short: 0.5, mid: 0.5, long: 0.5 },
        },
        lastUpdated: new Date(),
      };
    }

    const recent = digits.slice(-30);
    const longer = digits.slice(-60);

    // 1. Distribution drift (short vs longer-term even ratio)
    const evenShort = recent.filter((d) => d % 2 === 0).length / recent.length;
    const evenLong = longer.filter((d) => d % 2 === 0).length / longer.length;
    const drift = Math.abs(evenShort - evenLong);
    if (drift > 0.18) {
      signals.push({
        id: 'drift',
        label: 'Distribution drift',
        description: `Even/odd ratio shifted by ${(drift * 100).toFixed(1)}% recently — distribution is unstable.`,
        severity: drift > 0.28 ? 'high' : 'medium',
        score: Math.min(100, drift * 250),
      });
    }

    // 2. Anti-bias flip — when the stream sharply reverses immediately after a strong run.
    const antiFlip = this.detectAntiBiasFlip(digits);
    if (antiFlip > 0.6) {
      signals.push({
        id: 'antiflip',
        label: 'Anti-pattern reversals',
        description: 'Stream frequently reverses right after a strong bias forms — predictions are getting flipped.',
        severity: antiFlip > 0.8 ? 'high' : 'medium',
        score: antiFlip * 100,
      });
    }

    // 3. Abnormal streaks (long same-parity runs)
    const longestRun = this.longestParityRun(recent);
    if (longestRun >= 7) {
      signals.push({
        id: 'streak',
        label: 'Abnormal streak detected',
        description: `Run of ${longestRun} same-parity digits in a row (expected ≤6).`,
        severity: longestRun >= 9 ? 'high' : 'medium',
        score: Math.min(100, longestRun * 10),
      });
    }

    // 4. Entropy collapse (too predictable) or entropy explosion (too random)
    const entropy = this.entropy(recent);
    if (entropy < 0.78) {
      signals.push({
        id: 'entropy-low',
        label: 'Low entropy',
        description: `Entropy ${entropy.toFixed(2)} — distribution unusually narrow (possible RNG bias).`,
        severity: entropy < 0.7 ? 'high' : 'medium',
        score: (1 - entropy) * 120,
      });
    }

    // 5. Over/Under skew
    const overShort = recent.filter((d) => d > 4).length / recent.length;
    if (Math.abs(overShort - 0.5) > 0.22) {
      signals.push({
        id: 'ou-skew',
        label: 'Over/Under imbalance',
        description: `${(overShort * 100).toFixed(0)}% over-4 in recent window — heavily skewed.`,
        severity: Math.abs(overShort - 0.5) > 0.32 ? 'high' : 'medium',
        score: Math.abs(overShort - 0.5) * 200,
      });
    }

    // 6. Autocorrelation anomaly (negative autocorr ⇒ alternation manipulation)
    const auto = this.autocorrelation(recent);
    if (auto < -0.35) {
      signals.push({
        id: 'autocorr-neg',
        label: 'Forced alternation',
        description: `Autocorrelation ${auto.toFixed(2)} — digits alternate more than chance allows.`,
        severity: auto < -0.55 ? 'high' : 'medium',
        score: Math.min(100, Math.abs(auto) * 130),
      });
    }

    // Aggregate score
    const score = signals.length === 0
      ? 0
      : Math.min(100, signals.reduce((sum, s) => sum + s.score, 0) / Math.max(2, signals.length));

    let level: ManipulationLevel = 'normal';
    if (score >= 70) level = 'critical';
    else if (score >= 50) level = 'high';
    else if (score >= 25) level = 'suspicious';

    const recommendation =
      level === 'critical'
        ? '🛑 Stop trading — strong manipulation signals detected.'
        : level === 'high'
          ? '⚠️ Reduce stake and avoid auto-trade — patterns are unreliable.'
          : level === 'suspicious'
            ? '⚡ Trade cautiously — some anomalies present.'
            : '✅ Market behavior looks statistically normal.';

    // Compute dominant bias using multi-window analysis for instant, accurate updates.
    const dominantBias = this.computeDominantBias(digits, level);

    return {
      level,
      score: Math.round(score),
      signals,
      recommendation,
      dominantBias,
      lastUpdated: new Date(),
    };
  }

  private computeDominantBias(
    digits: number[],
    level: ManipulationLevel,
  ): DominantBias {
    // Multi-window analysis: short (10), mid (25), long (50) ticks.
    // Agreement across windows = high confidence. Recent window weighted heaviest.
    const w10 = digits.slice(-10);
    const w25 = digits.slice(-25);
    const w50 = digits.slice(-50);

    const evenRatio = (arr: number[]) => arr.filter((d) => d % 2 === 0).length / arr.length;
    const overRatio = (arr: number[]) => arr.filter((d) => d > 4).length / arr.length;

    // Parity ratios across windows
    const evenS = evenRatio(w10);
    const evenM = evenRatio(w25);
    const evenL = evenRatio(w50);
    // Weighted blend: short 50%, mid 30%, long 20% (responds instantly to new ticks)
    const evenBlend = evenS * 0.5 + evenM * 0.3 + evenL * 0.2;

    // Over/Under ratios across windows
    const overS = overRatio(w10);
    const overM = overRatio(w25);
    const overL = overRatio(w50);
    const overBlend = overS * 0.5 + overM * 0.3 + overL * 0.2;

    // Deltas from 50/50 baseline
    const parityDelta = evenBlend - 0.5;
    const ouDelta = overBlend - 0.5;

    // Strength = how far from balanced. Boost responsiveness (×220 instead of ×200).
    const parityStrength = Math.min(100, Math.abs(parityDelta) * 220);
    const ouStrength = Math.min(100, Math.abs(ouDelta) * 220);

    // Confidence = agreement across windows (do all 3 point the same direction?)
    const parityAgreement =
      ((evenS - 0.5) * (evenM - 0.5) > 0 ? 1 : 0) +
      ((evenM - 0.5) * (evenL - 0.5) > 0 ? 1 : 0) +
      ((evenS - 0.5) * (evenL - 0.5) > 0 ? 1 : 0);
    const ouAgreement =
      ((overS - 0.5) * (overM - 0.5) > 0 ? 1 : 0) +
      ((overM - 0.5) * (overL - 0.5) > 0 ? 1 : 0) +
      ((overS - 0.5) * (overL - 0.5) > 0 ? 1 : 0);

    // Pick stronger dimension, but break ties using confidence
    const useOU =
      ouStrength > parityStrength + 3 ||
      (Math.abs(ouStrength - parityStrength) <= 3 && ouAgreement > parityAgreement);

    const strength = Math.round(useOU ? ouStrength : parityStrength);
    const agreement = useOU ? ouAgreement : parityAgreement;
    // Confidence blends agreement (0-3 → 0-66) with raw strength (0-34)
    const confidence = Math.min(100, Math.round((agreement / 3) * 66 + (strength / 100) * 34));

    // Momentum: compare short window vs long window — is the bias accelerating or fading?
    const shortDelta = useOU ? overS - 0.5 : evenS - 0.5;
    const longDelta = useOU ? overL - 0.5 : evenL - 0.5;
    const sameDirection = shortDelta * longDelta > 0;
    let momentum: 'rising' | 'steady' | 'fading' = 'steady';
    if (sameDirection && Math.abs(shortDelta) > Math.abs(longDelta) * 1.15) momentum = 'rising';
    else if (!sameDirection || Math.abs(shortDelta) < Math.abs(longDelta) * 0.85) momentum = 'fading';

    const windowStats = useOU
      ? { short: overS, mid: overM, long: overL }
      : { short: evenS, mid: evenM, long: evenL };

    // Neutral if too weak OR confidence too low
    if (strength < 8 || confidence < 25) {
      return {
        type: 'NEUTRAL',
        strength,
        confidence,
        contract: 'No edge — wait',
        reason: 'Stream is balanced or windows disagree — no reliable entry.',
        momentum,
        windowStats,
      };
    }

    let type: DominantBiasType;
    let contract: string;
    let reason: string;

    if (useOU) {
      type = ouDelta > 0 ? 'OVER' : 'UNDER';
      contract = ouDelta > 0 ? 'Digits Over 4' : 'Digits Under 5';
      const pct = Math.round((ouDelta > 0 ? overS : 1 - overS) * 100);
      reason = `${pct}% of last 10 ticks ${ouDelta > 0 ? 'over 4' : 'under 5'} (mid: ${Math.round((ouDelta > 0 ? overM : 1 - overM) * 100)}%, long: ${Math.round((ouDelta > 0 ? overL : 1 - overL) * 100)}%) — execute ${contract}.`;
    } else {
      type = parityDelta > 0 ? 'EVEN' : 'ODD';
      contract = parityDelta > 0 ? 'Digits Even' : 'Digits Odd';
      const pct = Math.round((parityDelta > 0 ? evenS : 1 - evenS) * 100);
      reason = `${pct}% of last 10 ticks ${type.toLowerCase()} (mid: ${Math.round((parityDelta > 0 ? evenM : 1 - evenM) * 100)}%, long: ${Math.round((parityDelta > 0 ? evenL : 1 - evenL) * 100)}%) — execute ${contract}.`;
    }

    // Fade the bias only on critical manipulation (high alone is not enough to flip)
    if (level === 'critical') {
      const inverseMap: Record<Exclude<DominantBiasType, 'NEUTRAL'>, { type: DominantBiasType; contract: string }> = {
        EVEN: { type: 'ODD', contract: 'Digits Odd' },
        ODD: { type: 'EVEN', contract: 'Digits Even' },
        OVER: { type: 'UNDER', contract: 'Digits Under 5' },
        UNDER: { type: 'OVER', contract: 'Digits Over 4' },
      };
      const flipped = inverseMap[type];
      reason = `🛑 Critical manipulation — bias toward ${type} is a likely trap. Fade it: execute ${flipped.contract}.`;
      type = flipped.type;
      contract = flipped.contract;
    }

    return { type, strength, confidence, contract, reason, momentum, windowStats };
  }

  private detectAntiBiasFlip(digits: number[]): number {
    if (digits.length < 20) return 0;
    let flips = 0;
    let checks = 0;
    // Look at sliding windows of 6 — if 5+ are even, check next 3 for sudden reversal.
    for (let i = 0; i <= digits.length - 9; i++) {
      const window = digits.slice(i, i + 6);
      const next3 = digits.slice(i + 6, i + 9);
      const evens = window.filter((d) => d % 2 === 0).length;
      if (evens >= 5) {
        checks++;
        const nextEvens = next3.filter((d) => d % 2 === 0).length;
        if (nextEvens === 0) flips++;
      } else if (evens <= 1) {
        checks++;
        const nextOdds = next3.filter((d) => d % 2 !== 0).length;
        if (nextOdds === 0) flips++;
      }
    }
    return checks === 0 ? 0 : flips / checks;
  }

  private longestParityRun(digits: number[]): number {
    let max = 1;
    let cur = 1;
    for (let i = 1; i < digits.length; i++) {
      if (digits[i] % 2 === digits[i - 1] % 2) {
        cur++;
        max = Math.max(max, cur);
      } else {
        cur = 1;
      }
    }
    return max;
  }

  private entropy(digits: number[]): number {
    const freq = new Map<number, number>();
    digits.forEach((d) => freq.set(d, (freq.get(d) || 0) + 1));
    let h = 0;
    freq.forEach((count) => {
      const p = count / digits.length;
      h -= p * Math.log2(p);
    });
    return h / Math.log2(10);
  }

  private autocorrelation(digits: number[]): number {
    const mean = digits.reduce((a, b) => a + b, 0) / digits.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < digits.length - 1; i++) {
      num += (digits[i] - mean) * (digits[i + 1] - mean);
    }
    for (let i = 0; i < digits.length; i++) {
      den += Math.pow(digits[i] - mean, 2);
    }
    return den === 0 ? 0 : num / den;
  }
}
