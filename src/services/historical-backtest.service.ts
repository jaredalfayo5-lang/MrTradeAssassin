export interface BacktestResult {
    samples: number;
    trades: number;
    wins: number;
    losses: number;
    ties: number;
    winRate: number;
    netPoints: number;
    maxDrawdownPoints: number;
    lookback: number;
    scenario?: { stake: number; netPayoutPerWin: number; estimatedNet: number; breakEvenWinRate: number };
    disclaimer: string;
}

/**
 * Offline directional baseline replay. It does not call the Hybrid Prediction
 * Engine, Deriv proposal/buy APIs, or authorize live/demo execution.
 * At each step, compare the latest observed quote with the prior-window mean;
 * evaluate the direction against the next observed quote.
 */
export const runDirectionalBaselineBacktest = (input: number[], lookback = 10, scenario?: { stake: number; netPayoutPerWin: number }): BacktestResult => {
    const quotes = input.filter(value => Number.isFinite(value) && value > 0);
    const window = Math.max(5, Math.min(100, Math.floor(Number(lookback) || 10)));
    let wins = 0;
    let losses = 0;
    let ties = 0;
    let netPoints = 0;
    let equityPeak = 0;
    let maxDrawdownPoints = 0;

    for (let index = window; index < quotes.length - 1; index += 1) {
        const current = quotes[index];
        const history = quotes.slice(index - window, index);
        const mean = history.reduce((sum, quote) => sum + quote, 0) / history.length;
        if (!Number.isFinite(mean) || mean <= 0 || current === mean) continue;
        const direction = current > mean ? 1 : -1;
        const nextMove = quotes[index + 1] - current;
        const outcome = Math.sign(nextMove) * direction;
        if (outcome === 0) {
            ties += 1;
            continue;
        }
        if (outcome > 0) wins += 1;
        else losses += 1;
        netPoints += outcome;
        equityPeak = Math.max(equityPeak, netPoints);
        maxDrawdownPoints = Math.max(maxDrawdownPoints, equityPeak - netPoints);
    }

    const trades = wins + losses;
    return {
        samples: quotes.length,
        trades,
        wins,
        losses,
        ties,
        winRate: trades ? (wins / trades) * 100 : 0,
        netPoints,
        maxDrawdownPoints,
        lookback: window,
        ...(scenario && Number.isFinite(scenario.stake) && scenario.stake > 0 && Number.isFinite(scenario.netPayoutPerWin) && scenario.netPayoutPerWin > 0 ? { scenario: { stake: scenario.stake, netPayoutPerWin: scenario.netPayoutPerWin, estimatedNet: wins * scenario.netPayoutPerWin - losses * scenario.stake, breakEvenWinRate: (scenario.stake / (scenario.stake + scenario.netPayoutPerWin)) * 100 } } : {}),
        disclaimer: 'Offline one-step directional baseline only. No contract payout, spread, latency, stake, or execution costs are modelled. Optional payout scenario is user-supplied and hypothetical, not a Deriv quote. Results are not a forecast and do not represent Hybrid Engine approval or authorize trades.',
    };
};
