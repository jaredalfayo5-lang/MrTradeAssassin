import { Prediction, Tick, PatternStats } from '../types/deriv';
import { AdaptiveDigitEngine, AdaptiveReport } from './adaptiveEngine';

export class PatternAnalyzer {
  private digitBuffer: number[] = [];
  private readonly bufferSize = 200; // Increased for better pattern analysis
  private patternHistory: Map<string, PatternStats> = new Map();
  private predictionHistory: Array<{ prediction: string; actual: number; correct: boolean }> = [];
  /** Live study of Deriv's digit-generation behaviour (per-minute adaptive). */
  private adaptive = new AdaptiveDigitEngine();
  private lastReport: AdaptiveReport | null = null;

  addTick(tick: Tick) {
    this.digitBuffer.push(tick.lastDigit);
    if (this.digitBuffer.length > this.bufferSize) {
      this.digitBuffer.shift();
    }
    this.adaptive.ingest(tick.lastDigit, tick.epoch);
  }

  /** Fresh adaptive read-out of the current digit regime. */
  getAdaptiveReport(): AdaptiveReport {
    this.lastReport = this.adaptive.analyze();
    return this.lastReport;
  }

  getBuffer(): number[] {
    return [...this.digitBuffer];
  }


  recordPatternOutcome(pattern: string, isWin: boolean, confidence: number) {
    const existing = this.patternHistory.get(pattern) || {
      pattern,
      occurrences: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      avgConfidence: 0,
    };

    existing.occurrences++;
    if (isWin) {
      existing.wins++;
    } else {
      existing.losses++;
    }
    existing.winRate = (existing.wins / existing.occurrences) * 100;
    existing.avgConfidence = 
      (existing.avgConfidence * (existing.occurrences - 1) + confidence) / existing.occurrences;

    this.patternHistory.set(pattern, existing);
  }

  getPatternStats(): PatternStats[] {
    return Array.from(this.patternHistory.values())
      .sort((a, b) => b.occurrences - a.occurrences)
      .slice(0, 10);
  }

  /**
   * Adaptive prediction layer.
   * Runs the raw statistical engine, then re-weights and filters every signal
   * against the live digit-distribution regime so the tool tracks Deriv's
   * algorithm as it changes minute by minute instead of trading a stale edge.
   */
  analyzePredictions(): Prediction[] {
    const raw = this.analyzeRawPredictions();
    const report = this.getAdaptiveReport();

    // Algorithm is re-seeding — every historical edge is invalid right now.
    if (report.regime === 'shifting') return [];

    const aligned = (type: Prediction['type'], digit?: number): number => {
      // Returns a bonus/penalty factor based on agreement with the live regime.
      if (type === 'EVEN' || type === 'ODD') {
        if (!report.parity.significant) return 0.88;
        return report.parity.side === type ? 1.1 : 0;
      }
      if (type === 'OVER' || type === 'UNDER') {
        if (!report.range.significant) return 0.88;
        return report.range.side === type ? 1.1 : 0;
      }
      if (type === 'MATCHES') {
        return digit !== undefined && report.hottest?.digit === digit ? 1.12 : 0.85;
      }
      if (type === 'DIFFERS') {
        return digit !== undefined && report.coldest?.digit === digit ? 1.12 : 0.85;
      }
      return 1;
    };

    return raw
      .map((p) => {
        const adjusted = Math.round(
          p.confidence * report.confidenceMultiplier * aligned(p.type, p.digit),
        );
        return {
          ...p,
          confidence: Math.max(0, Math.min(95, adjusted)),
          strategy: `${p.strategy} | Regime: ${report.regime} (${report.regimeAgeSec}s, drift ${report.driftIndex}%)`,
        };
      })
      .filter((p) => p.confidence >= 62)
      .sort((a, b) => b.confidence - a.confidence);
  }

  private analyzeRawPredictions(): Prediction[] {

    // Require substantial data for highly accurate predictions (60-90% range)
    if (this.digitBuffer.length < 50) {
      return [];
    }

    const predictions: Prediction[] = [];
    const recentDigits = this.digitBuffer.slice(-35); // Increased window
    const shortTermDigits = this.digitBuffer.slice(-20); // More recent data
    const midTermDigits = this.digitBuffer.slice(-65); // Deeper history
    
    // Multi-timeframe analysis
    const shortTermAnalysis = this.analyzeDistribution(shortTermDigits);
    const midTermAnalysis = this.analyzeDistribution(midTermDigits);
    
    // Advanced pattern detection with multiple confirmations
    const patterns = this.detectAdvancedPatterns(recentDigits);
    const markovPrediction = this.markovChainAnalysis(recentDigits);
    const autocorrelation = this.calculateAutocorrelation(recentDigits);
    const entropy = this.calculateEntropy(recentDigits);
    
    // Even/Odd Analysis with multi-timeframe confirmation
    const evenCountShort = shortTermDigits.filter(d => d % 2 === 0).length;
    const oddCountShort = shortTermDigits.length - evenCountShort;
    const evenCountMid = midTermDigits.filter(d => d % 2 === 0).length;
    const oddCountMid = midTermDigits.length - evenCountMid;
    
    // Over/Under Analysis with multi-timeframe confirmation
    const overCountShort = shortTermDigits.filter(d => d > 4).length;
    const underCountShort = shortTermDigits.filter(d => d <= 4).length;
    const overCountMid = midTermDigits.filter(d => d > 4).length;
    const underCountMid = midTermDigits.length - overCountMid;

    // Advanced momentum and trend detection
    const momentum = this.detectStrongMomentum(recentDigits);
    const reversal = this.detectConfirmedReversal(recentDigits);
    const volatilitySpike = this.detectVolatilitySpike(recentDigits);
    const sequencePattern = this.detectSequencePattern(recentDigits);
    const clusterPattern = this.detectClusterPattern(recentDigits);
    const trendStrength = this.calculateTrendStrength(recentDigits);
    const cycleDetection = this.detectCycles(recentDigits);

    // Generate predictions for 1 and 2 tick timeframes only (highest accuracy)
    const timeframes: Array<'1 tick' | '2 ticks'> = ['1 tick', '2 ticks'];
    
    timeframes.forEach((timeframe) => {
      // Even/Odd predictions with stricter multi-layer confirmation.
      // Stricter gating: require a bigger edge, stronger trend, AND either
      // Markov agreement or very low entropy — filters noisy entries out.
      const evenEdge = this.calculateEdge(evenCountShort, oddCountShort, evenCountMid, oddCountMid);
      const oddEdge = this.calculateEdge(oddCountShort, evenCountShort, oddCountMid, evenCountMid);
      const lowEntropy = entropy < 0.74;
      const strongTrend = trendStrength > 0.72;
      // Confluence helper — at least 2 corroborating non-trend signals.
      const confluence = (markovAgree: boolean) =>
        [markovAgree, lowEntropy, momentum, clusterPattern, sequencePattern, !volatilitySpike]
          .filter(Boolean).length >= 3;

      if (
        evenEdge > 0.28 &&
        (momentum || strongTrend) &&
        confluence(markovPrediction === 'EVEN')
      ) {
        const confidence = this.calculateEliteConfidence(
          evenCountShort,
          oddCountShort,
          evenCountMid,
          oddCountMid,
          momentum,
          volatilitySpike,
          sequencePattern,
          clusterPattern,
          trendStrength,
          markovPrediction === 'EVEN',
          autocorrelation,
          entropy,
          cycleDetection,
          timeframe
        );
        
        // Only show predictions with 60%+ confidence (targeting 60-90% range)
        if (confidence >= 60 && confidence <= 90) {
          const entryTime = this.calculateEntryTime(timeframe);
          predictions.push({
            type: 'EVEN',
            timeframe,
            confidence,
            entryTime,
            strategy: this.generateAdvancedStrategy('EVEN', {
              momentum,
              reversal,
              volatilitySpike,
              sequencePattern,
              clusterPattern,
              trendStrength,
              markovPrediction,
              entropy,
            }),
            entryStrategy: this.generateEliteEntryStrategy('EVEN', timeframe, confidence, {
              momentum,
              reversal,
              volatilitySpike,
              sequencePattern,
              clusterPattern,
              trendStrength,
              autocorrelation,
              entropy,
            }),
            executionSteps: this.generateExecutionSteps('EVEN', timeframe, entryTime),
            bias: this.determineBias(momentum, reversal, volatilitySpike),
          });
        }
      }
      
      if (
        oddEdge > 0.28 &&
        (momentum || strongTrend) &&
        confluence(markovPrediction === 'ODD')
      ) {
        const confidence = this.calculateEliteConfidence(
          oddCountShort,
          evenCountShort,
          oddCountMid,
          evenCountMid,
          momentum,
          volatilitySpike,
          sequencePattern,
          clusterPattern,
          trendStrength,
          markovPrediction === 'ODD',
          autocorrelation,
          entropy,
          cycleDetection,
          timeframe
        );
        
        if (confidence >= 60 && confidence <= 90) {
          const entryTime = this.calculateEntryTime(timeframe);
          predictions.push({
            type: 'ODD',
            timeframe,
            confidence,
            entryTime,
            strategy: this.generateAdvancedStrategy('ODD', {
              momentum,
              reversal,
              volatilitySpike,
              sequencePattern,
              clusterPattern,
              trendStrength,
              markovPrediction,
              entropy,
            }),
            entryStrategy: this.generateEliteEntryStrategy('ODD', timeframe, confidence, {
              momentum,
              reversal,
              volatilitySpike,
              sequencePattern,
              clusterPattern,
              trendStrength,
              autocorrelation,
              entropy,
            }),
            executionSteps: this.generateExecutionSteps('ODD', timeframe, entryTime),
            bias: this.determineBias(momentum, reversal, volatilitySpike),
          });
        }
      }

      // Over/Under predictions with stricter edge calculation
      const overEdge = this.calculateEdge(overCountShort, underCountShort, overCountMid, underCountMid);
      const underEdge = this.calculateEdge(underCountShort, overCountShort, underCountMid, overCountMid);
      
      if (
        overEdge > 0.28 &&
        (momentum || strongTrend) &&
        confluence(markovPrediction === 'OVER')
      ) {
        const confidence = this.calculateEliteConfidence(
          overCountShort,
          underCountShort,
          overCountMid,
          underCountMid,
          momentum,
          volatilitySpike,
          sequencePattern,
          clusterPattern,
          trendStrength,
          markovPrediction === 'OVER',
          autocorrelation,
          entropy,
          cycleDetection,
          timeframe
        );
        
        if (confidence >= 60 && confidence <= 90) {
          const entryTime = this.calculateEntryTime(timeframe);
          predictions.push({
            type: 'OVER',
            timeframe,
            confidence,
            entryTime,
            strategy: this.generateAdvancedStrategy('OVER', {
              momentum,
              reversal,
              volatilitySpike,
              sequencePattern,
              clusterPattern,
              trendStrength,
              markovPrediction,
              entropy,
            }),
            entryStrategy: this.generateEliteEntryStrategy('OVER', timeframe, confidence, {
              momentum,
              reversal,
              volatilitySpike,
              sequencePattern,
              clusterPattern,
              trendStrength,
              autocorrelation,
              entropy,
            }),
            executionSteps: this.generateExecutionSteps('OVER', timeframe, entryTime),
            bias: this.determineBias(momentum, reversal, volatilitySpike),
          });
        }
      }
      
      if (
        underEdge > 0.28 &&
        (momentum || strongTrend) &&
        confluence(markovPrediction === 'UNDER')
      ) {
        const confidence = this.calculateEliteConfidence(
          underCountShort,
          overCountShort,
          underCountMid,
          overCountMid,
          momentum,
          volatilitySpike,
          sequencePattern,
          clusterPattern,
          trendStrength,
          markovPrediction === 'UNDER',
          autocorrelation,
          entropy,
          cycleDetection,
          timeframe
        );
        
        if (confidence >= 60 && confidence <= 90) {
          const entryTime = this.calculateEntryTime(timeframe);
          predictions.push({
            type: 'UNDER',
            timeframe,
            confidence,
            entryTime,
            strategy: this.generateAdvancedStrategy('UNDER', {
              momentum,
              reversal,
              volatilitySpike,
              sequencePattern,
              clusterPattern,
              trendStrength,
              markovPrediction,
              entropy,
            }),
            entryStrategy: this.generateEliteEntryStrategy('UNDER', timeframe, confidence, {
              momentum,
              reversal,
              volatilitySpike,
              sequencePattern,
              clusterPattern,
              trendStrength,
              autocorrelation,
              entropy,
            }),
            executionSteps: this.generateExecutionSteps('UNDER', timeframe, entryTime),
            bias: this.determineBias(momentum, reversal, volatilitySpike),
          });
        }
      }
    });

    // Return only high-quality predictions within 60-90% confidence range
    return predictions
      .filter(p => p.confidence >= 60 && p.confidence <= 90)
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, 6); // Limit to top 6 most confident predictions
  }

  private analyzeDistribution(digits: number[]) {
    return {
      even: digits.filter(d => d % 2 === 0).length / digits.length,
      odd: digits.filter(d => d % 2 !== 0).length / digits.length,
      over: digits.filter(d => d > 4).length / digits.length,
      under: digits.filter(d => d <= 4).length / digits.length,
    };
  }

  private calculateEdge(
    mainCountShort: number,
    oppositeCountShort: number,
    mainCountMid: number,
    oppositeCountMid: number
  ): number {
    const shortTermEdge = (mainCountShort - oppositeCountShort) / (mainCountShort + oppositeCountShort);
    const midTermEdge = (mainCountMid - oppositeCountMid) / (mainCountMid + oppositeCountMid);
    return (shortTermEdge * 0.6 + midTermEdge * 0.4); // Weight recent more heavily
  }

  private markovChainAnalysis(digits: number[]): string {
    // Analyze last 3 digits to predict next
    if (digits.length < 10) return '';
    
    const last3 = digits.slice(-3);
    const evenOddPattern = last3.map(d => d % 2 === 0 ? 'E' : 'O').join('');
    
    // Count pattern occurrences and their outcomes
    const patternCounts: { [key: string]: { even: number; odd: number } } = {};
    
    for (let i = 0; i < digits.length - 3; i++) {
      const pattern = digits.slice(i, i + 3).map(d => d % 2 === 0 ? 'E' : 'O').join('');
      const next = digits[i + 3];
      const nextEvenOdd = next % 2 === 0 ? 'even' : 'odd';
      
      if (!patternCounts[pattern]) {
        patternCounts[pattern] = { even: 0, odd: 0 };
      }
      patternCounts[pattern][nextEvenOdd]++;
    }
    
    const currentPattern = patternCounts[evenOddPattern];
    if (!currentPattern) return '';
    
    const total = currentPattern.even + currentPattern.odd;
    if (total < 4) return '';
    // Laplace-smoothed probability — more reliable on small samples.
    const evenProb = (currentPattern.even + 1) / (total + 2);
    if (evenProb > 0.68) return 'EVEN';
    if (evenProb < 0.32) return 'ODD';
    
    // Similar for OVER/UNDER
    const overUnderPattern = last3.map(d => d > 4 ? 'V' : 'U').join('');
    const ouPatternCounts: { [key: string]: { over: number; under: number } } = {};
    
    for (let i = 0; i < digits.length - 3; i++) {
      const pattern = digits.slice(i, i + 3).map(d => d > 4 ? 'V' : 'U').join('');
      const next = digits[i + 3];
      const nextOverUnder = next > 4 ? 'over' : 'under';
      
      if (!ouPatternCounts[pattern]) {
        ouPatternCounts[pattern] = { over: 0, under: 0 };
      }
      ouPatternCounts[pattern][nextOverUnder]++;
    }
    
    const currentOUPattern = ouPatternCounts[overUnderPattern];
    if (currentOUPattern) {
      const ouTotal = currentOUPattern.over + currentOUPattern.under;
      if (ouTotal >= 4) {
        const overProb = (currentOUPattern.over + 1) / (ouTotal + 2);
        if (overProb > 0.68) return 'OVER';
        if (overProb < 0.32) return 'UNDER';
      }
    }
    
    return '';
  }

  private calculateAutocorrelation(digits: number[]): number {
    if (digits.length < 10) return 0;
    
    const mean = digits.reduce((a, b) => a + b, 0) / digits.length;
    let numerator = 0;
    let denominator = 0;
    
    for (let i = 0; i < digits.length - 1; i++) {
      numerator += (digits[i] - mean) * (digits[i + 1] - mean);
    }
    
    for (let i = 0; i < digits.length; i++) {
      denominator += Math.pow(digits[i] - mean, 2);
    }
    
    return denominator === 0 ? 0 : numerator / denominator;
  }

  private calculateEntropy(digits: number[]): number {
    const frequency = new Map<number, number>();
    digits.forEach(d => frequency.set(d, (frequency.get(d) || 0) + 1));
    
    let entropy = 0;
    frequency.forEach(count => {
      const probability = count / digits.length;
      entropy -= probability * Math.log2(probability);
    });
    
    return entropy / Math.log2(10); // Normalize to 0-1
  }

  private detectStrongMomentum(digits: number[]): boolean {
    if (digits.length < 12) return false;
    const recent = digits.slice(-12);
    const evenCount = recent.filter(d => d % 2 === 0).length;
    // Stricter momentum detection for higher accuracy
    return evenCount >= 9 || evenCount <= 3;
  }

  private detectConfirmedReversal(digits: number[]): boolean {
    if (digits.length < 18) return false;
    const first8 = digits.slice(-18, -10).filter(d => d % 2 === 0).length;
    const last8 = digits.slice(-10).filter(d => d % 2 === 0).length;
    // Stronger reversal confirmation needed
    return Math.abs(first8 - last8) >= 5;
  }

  private calculateTrendStrength(digits: number[]): number {
    if (digits.length < 15) return 0;
    
    const recent = digits.slice(-15);
    const evenCount = recent.filter(d => d % 2 === 0).length;
    const overCount = recent.filter(d => d > 4).length;
    
    // More conservative trend strength calculation
    const evenStrength = Math.abs(evenCount - 7.5) / 7.5;
    const overStrength = Math.abs(overCount - 7.5) / 7.5;
    
    return Math.max(evenStrength, overStrength);
  }

  private detectCycles(digits: number[]): boolean {
    if (digits.length < 20) return false;
    
    // Look for repeating patterns of length 3-5
    for (let len = 3; len <= 5; len++) {
      const pattern1 = digits.slice(-len);
      const pattern2 = digits.slice(-len * 2, -len);
      
      let matches = 0;
      for (let i = 0; i < len; i++) {
        if (pattern1[i] % 2 === pattern2[i] % 2) matches++;
      }
      
      if (matches >= len - 1) return true;
    }
    
    return false;
  }

  private calculateEliteConfidence(
    majorCountShort: number,
    minorCountShort: number,
    majorCountMid: number,
    minorCountMid: number,
    momentum: boolean,
    volatilitySpike: boolean,
    sequencePattern: boolean,
    clusterPattern: boolean,
    trendStrength: number,
    markovMatch: boolean,
    autocorrelation: number,
    entropy: number,
    cycleDetection: boolean,
    timeframe: string
  ): number {
    // Base confidence from multi-timeframe data
    const shortTermConf = (majorCountShort / (majorCountShort + minorCountShort)) * 100;
    const midTermConf = (majorCountMid / (majorCountMid + minorCountMid)) * 100;
    
    // Balanced weighting for 60-90% accuracy range
    let confidence = shortTermConf * 0.65 + midTermConf * 0.35;

    // Refined pattern bonuses for realistic accuracy
    if (momentum) confidence += 8;
    if (volatilitySpike) confidence += 4;
    if (sequencePattern) confidence += 3;
    if (clusterPattern) confidence += 3;
    if (markovMatch) confidence += 7;
    if (cycleDetection) confidence += 4;
    
    // Trend strength bonus (reduced for realistic range)
    confidence += trendStrength * 10;
    
    // Autocorrelation bonus (indicates predictability)
    if (Math.abs(autocorrelation) > 0.35) {
      confidence += 6;
    } else if (Math.abs(autocorrelation) > 0.25) {
      confidence += 3;
    }
    
    // Entropy adjustments (critical for accuracy)
    if (entropy > 0.9) {
      confidence -= 12; // Strong penalty for high randomness
    } else if (entropy < 0.65) {
      confidence += 7; // Bonus for high predictability
    } else if (entropy < 0.75) {
      confidence += 3;
    }

    // Timeframe adjustments (1 and 2 ticks only)
    const timeframeBonus = {
      '1 tick': 2,  // Slight bonus for immediate prediction
      '2 ticks': 1,
    };
    confidence += timeframeBonus[timeframe as keyof typeof timeframeBonus] || 0;

    // Multi-pattern confluence (stricter requirements)
    const patternCount = [
      momentum,
      volatilitySpike,
      sequencePattern,
      clusterPattern,
      markovMatch,
      cycleDetection,
      trendStrength > 0.65,
      Math.abs(autocorrelation) > 0.3,
      entropy < 0.8
    ].filter(Boolean).length;
    
    if (patternCount >= 6) confidence += 8;
    else if (patternCount >= 5) confidence += 5;
    else if (patternCount >= 4) confidence += 3;
    else if (patternCount < 3) confidence -= 5; // Penalty for weak confluence
    
    // Target 60-90% range (realistic and achievable)
    confidence = Math.max(50, Math.min(90, Math.round(confidence)));
    
    // Only return if within target range
    return confidence >= 60 && confidence <= 90 ? confidence : 0;
  }

  private detectAdvancedPatterns(digits: number[]) {
    return {
      hasRun: this.hasRunPattern(digits),
      hasAlternating: this.hasAlternatingPattern(digits),
      hasClustering: this.detectClusterPattern(digits),
      hasSequence: this.detectSequencePattern(digits),
    };
  }

  private hasRunPattern(digits: number[]): boolean {
    let maxRun = 1;
    let currentRun = 1;
    
    for (let i = 1; i < digits.length; i++) {
      if ((digits[i] % 2) === (digits[i - 1] % 2)) {
        currentRun++;
        maxRun = Math.max(maxRun, currentRun);
      } else {
        currentRun = 1;
      }
    }
    
    return maxRun >= 5;
  }

  private hasAlternatingPattern(digits: number[]): boolean {
    let alternating = 0;
    for (let i = 1; i < digits.length; i++) {
      if ((digits[i] % 2) !== (digits[i - 1] % 2)) {
        alternating++;
      }
    }
    return alternating >= digits.length * 0.7;
  }

  private detectClusterPattern(digits: number[]): boolean {
    const recent = digits.slice(-8);
    const ranges = [
      recent.filter(d => d <= 2).length,
      recent.filter(d => d >= 3 && d <= 5).length,
      recent.filter(d => d >= 6 && d <= 7).length,
      recent.filter(d => d >= 8).length,
    ];
    
    return Math.max(...ranges) >= 5;
  }

  private detectSequencePattern(digits: number[]): boolean {
    const recent = digits.slice(-6);
    let sequences = 0;
    
    for (let i = 1; i < recent.length; i++) {
      const diff = Math.abs(recent[i] - recent[i - 1]);
      if (diff === 1 || diff === 9) sequences++;
    }
    
    return sequences >= 3;
  }

  private detectMomentum(digits: number[]): boolean {
    if (digits.length < 7) return false;
    const recent = digits.slice(-7);
    const evenCount = recent.filter(d => d % 2 === 0).length;
    return evenCount >= 5 || evenCount <= 2;
  }

  private detectReversal(digits: number[]): boolean {
    if (digits.length < 10) return false;
    const recent = digits.slice(-10);
    const first5Even = recent.slice(0, 5).filter(d => d % 2 === 0).length;
    const last5Even = recent.slice(-5).filter(d => d % 2 === 0).length;
    return Math.abs(first5Even - last5Even) >= 3;
  }

  private detectVolatilitySpike(digits: number[]): boolean {
    if (digits.length < 7) return false;
    const recent = digits.slice(-7);
    const variance = this.calculateVariance(recent);
    return variance > 6.5;
  }

  private calculateVariance(digits: number[]): number {
    const mean = digits.reduce((a, b) => a + b, 0) / digits.length;
    const squaredDiffs = digits.map(d => Math.pow(d - mean, 2));
    return squaredDiffs.reduce((a, b) => a + b, 0) / digits.length;
  }

  private calculateAdvancedConfidence(
    majorCount: number,
    minorCount: number,
    momentum: boolean,
    volatilitySpike: boolean,
    sequencePattern: boolean,
    clusterPattern: boolean,
    timeframe: string
  ): number {
    const baseConfidence = (majorCount / (majorCount + minorCount)) * 100;
    let confidence = baseConfidence;

    // Pattern bonuses
    if (momentum) confidence += 8;
    if (volatilitySpike) confidence += 5;
    if (sequencePattern) confidence += 4;
    if (clusterPattern) confidence += 3;

    // Timeframe adjustments
    const timeframeBonus = {
      '1 tick': -2,  // Shorter timeframes have slightly lower confidence
      '2 ticks': -1,
      '3 ticks': 0,
      '4 ticks': 0,
      '5 ticks': 1,
      '6 ticks': 2,
      '7 ticks': 3,
      '8 ticks': 4,
    };
    confidence += timeframeBonus[timeframe as keyof typeof timeframeBonus] || 0;

    // Strong pattern confluence
    const patterns = [momentum, volatilitySpike, sequencePattern, clusterPattern].filter(Boolean).length;
    if (patterns >= 3) confidence += 5;

    return Math.min(Math.round(confidence), 95);
  }

  private calculateEntryTime(timeframe: string): Date {
    const now = new Date();
    // Calculate precise entry timing based on pattern confidence
    // Add delay to align with next tick window for optimal entry
    const delays = { 
      '1 tick': 2,   // 2 seconds to prepare and enter (quick execution)
      '2 ticks': 3,   // 3 seconds for 2 tick entry
      '3 ticks': 4,   // 4 seconds for 3 tick setup
      '4 ticks': 5,   // 5 seconds for 4 tick setup
      '5 ticks': 6,   // 6 seconds for 5 tick entry
      '6 ticks': 8,   // 8 seconds for 6 tick setup
      '7 ticks': 10,  // 10 seconds for 7 tick entry
      '8 ticks': 12   // 12 seconds for 8 tick positioning
    };
    const seconds = delays[timeframe as keyof typeof delays] || 8;
    
    // Add milliseconds for precise timing
    const entryTime = new Date(now.getTime() + seconds * 1000);
    
    return entryTime;
  }

  private generateAdvancedStrategy(
    type: string,
    patterns: {
      momentum: boolean;
      reversal: boolean;
      volatilitySpike: boolean;
      sequencePattern: boolean;
      clusterPattern: boolean;
      trendStrength: number;
      markovPrediction: string;
      entropy: number;
    }
  ): string {
    const strategies = [];

    if (patterns.momentum && patterns.trendStrength > 0.7) {
      strategies.push(`POWERFUL ${type} momentum detected with ${(patterns.trendStrength * 100).toFixed(0)}% trend strength`);
    } else if (patterns.momentum) {
      strategies.push(`Strong ${type} momentum with sustained directional bias`);
    }
    
    if (patterns.reversal) {
      strategies.push('Confirmed pattern reversal creating high-probability entry');
    }
    
    if (patterns.volatilitySpike && patterns.entropy < 0.8) {
      strategies.push('Volatility expansion with low entropy (high predictability)');
    } else if (patterns.volatilitySpike) {
      strategies.push('Volatility expansion favoring this direction');
    }
    
    if (patterns.sequencePattern) {
      strategies.push('Sequential digit pattern alignment detected');
    }
    
    if (patterns.clusterPattern) {
      strategies.push('Strong cluster formation supporting prediction');
    }
    
    if (patterns.markovPrediction === type) {
      strategies.push('Markov chain analysis confirms direction');
    }
    
    if (patterns.entropy < 0.7) {
      strategies.push('Low market entropy indicates high predictability');
    }
    
    if (strategies.length === 0) {
      strategies.push(`Multi-timeframe statistical edge for ${type}`);
    }

    // Add confluence note
    const patternCount = [
      patterns.momentum,
      patterns.reversal,
      patterns.volatilitySpike,
      patterns.sequencePattern,
      patterns.clusterPattern,
      patterns.markovPrediction === type,
      patterns.trendStrength > 0.6,
      patterns.entropy < 0.8
    ].filter(Boolean).length;
    
    if (patternCount >= 5) {
      strategies.push(`ELITE CONFLUENCE: ${patternCount} indicators aligned - HIGHEST PROBABILITY SETUP`);
    } else if (patternCount >= 4) {
      strategies.push(`STRONG CONFLUENCE: ${patternCount} indicators aligned`);
    } else if (patternCount >= 3) {
      strategies.push(`GOOD CONFLUENCE: ${patternCount} indicators aligned`);
    }

    return strategies.join('. ');
  }

  private generateEliteEntryStrategy(
    type: string,
    timeframe: string,
    confidence: number,
    patterns: {
      momentum: boolean;
      reversal: boolean;
      volatilitySpike: boolean;
      sequencePattern: boolean;
      clusterPattern: boolean;
      trendStrength: number;
      autocorrelation: number;
      entropy: number;
    }
  ): string {
    const entries = [];
    
    // Advanced market condition analysis
    if (patterns.momentum && patterns.trendStrength > 0.7) {
      entries.push(`ELITE SETUP: Extremely strong ${(patterns.trendStrength * 100).toFixed(0)}% directional momentum with low entropy`);
    } else if (patterns.momentum) {
      entries.push('STRONG MOMENTUM: Market showing powerful directional bias');
    } else if (patterns.reversal) {
      entries.push('REVERSAL CONFIRMED: High-probability counter-trend opportunity detected');
    } else if (patterns.entropy < 0.7) {
      entries.push('HIGH PREDICTABILITY: Low market entropy creating favorable conditions');
    } else {
      entries.push('STATISTICAL EDGE: Multi-timeframe analysis confirms directional bias');
    }

    // Advanced entry timing with autocorrelation context
    if (Math.abs(patterns.autocorrelation) > 0.3) {
      entries.push(`Position for ${type} on ${timeframe} contract - Strong autocorrelation (${(patterns.autocorrelation * 100).toFixed(0)}%) indicates predictable movement`);
    } else {
      entries.push(`Position for ${type} on ${timeframe} contract`);
    }
    
    // Enhanced risk context
    if (confidence >= 85) {
      entries.push('ELITE CONFIDENCE: Multiple advanced indicators aligned - Maximum conviction trade');
    } else if (confidence >= 80) {
      entries.push('VERY HIGH CONFIDENCE: Strong multi-pattern confirmation - High probability setup');
    } else if (confidence >= 75) {
      entries.push('HIGH CONFIDENCE: Good pattern alignment with favorable conditions');
    } else {
      entries.push('MODERATE CONFIDENCE: Reasonable setup - use standard position sizing');
    }

    // Advanced pattern-specific guidance
    if (patterns.volatilitySpike && patterns.entropy < 0.8) {
      entries.push('VOLATILITY + LOW ENTROPY: Explosive movement expected in predictable direction');
    } else if (patterns.volatilitySpike) {
      entries.push('Volatility expansion detected - anticipate accelerated price action');
    }
    
    if (patterns.sequencePattern && patterns.clusterPattern) {
      entries.push('DUAL PATTERN CONFIRMATION: Sequential and cluster patterns both support this direction');
    } else if (patterns.sequencePattern) {
      entries.push('Sequential pattern reinforces directional bias');
    }
    
    if (patterns.trendStrength > 0.8) {
      entries.push('EXTREME TREND STRENGTH: Rare high-probability opportunity');
    }

    return entries.join('. ');
  }

  private generateExecutionSteps(type: string, timeframe: string, entryTime: Date): string[] {
    const steps = [];
    
    // Format entry time with seconds
    const hours = entryTime.getHours().toString().padStart(2, '0');
    const minutes = entryTime.getMinutes().toString().padStart(2, '0');
    const seconds = entryTime.getSeconds().toString().padStart(2, '0');
    const exactTime = `${hours}:${minutes}:${seconds}`;
    
    steps.push(`1. Prepare to enter ${type} trade on your Deriv platform`);
    steps.push(`2. Select ${timeframe} contract from available tick options`);
    steps.push(`3. Set your stake amount based on your risk management rules`);
    steps.push(`4. Enter at exactly ${exactTime} (precise timing critical)`);
    steps.push(`5. Confirm trade immediately once timer countdown reaches entry time`);
    steps.push(`6. Monitor position - avoid early exits unless stop-loss triggered`);
    
    return steps;
  }

  private determineBias(
    momentum: boolean,
    reversal: boolean,
    volatilitySpike: boolean
  ): 'momentum' | 'reversal' | 'volatility' | 'time-based' {
    if (momentum && !reversal) return 'momentum';
    if (reversal) return 'reversal';
    if (volatilitySpike) return 'volatility';
    return 'time-based';
  }

  getDigitFrequency(): Map<number, number> {
    const frequency = new Map<number, number>();
    for (let i = 0; i < 10; i++) {
      frequency.set(i, 0);
    }
    
    this.digitBuffer.forEach(digit => {
      frequency.set(digit, (frequency.get(digit) || 0) + 1);
    });
    
    return frequency;
  }

  reset() {
    this.digitBuffer = [];
    this.adaptive.reset();
    this.lastReport = null;

  }
}
