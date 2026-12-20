export type AccountScopedTrade = {
    accountLoginId?: string;
    status?: string;
};

/**
 * Return records belonging to one explicitly identified Deriv account.
 * Unscoped legacy records are intentionally excluded: attributing them to the
 * currently selected account could leak or misstate another account's history.
 */
export const selectAccountTrades = <T extends AccountScopedTrade>(trades: T[], loginId: string): T[] => {
    const accountId = String(loginId || '').trim();
    if (!accountId || !Array.isArray(trades)) return [];
    return trades.filter(trade => trade.accountLoginId === accountId);
};

export const selectOpenAccountTrades = <T extends AccountScopedTrade>(trades: T[], loginId: string): T[] =>
    selectAccountTrades(trades, loginId).filter(trade => trade.status === 'OPEN');

/**
 * Clear settled records for the selected account while retaining its open
 * contracts and every other account's records. With no authenticated account,
 * leave the source unchanged (bounded by maxRecords).
 */
export const resetAccountTradeHistory = <T extends AccountScopedTrade>(
    trades: T[],
    loginId: string,
    maxRecords = 500,
): T[] => {
    const accountId = String(loginId || '').trim();
    const limit = Number.isFinite(maxRecords) ? Math.max(0, Math.floor(maxRecords)) : 500;
    if (!Array.isArray(trades)) return [];
    if (!accountId) return trades.slice(0, limit);
    return trades
        .filter(trade => trade.accountLoginId !== accountId || trade.status === 'OPEN')
        .slice(0, limit);
};
