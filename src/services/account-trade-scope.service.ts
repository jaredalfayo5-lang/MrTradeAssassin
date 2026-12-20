export type AccountScopedTrade = { accountLoginId?: string; status: string };

/** Return only records belonging to the authenticated account; an empty login sees none. */
export const selectAccountTrades = <T extends AccountScopedTrade>(trades: T[], loginId: string): T[] =>
    loginId ? trades.filter(trade => trade.accountLoginId === loginId) : [];

export const selectOpenAccountTrades = <T extends AccountScopedTrade>(trades: T[], loginId: string): T[] =>
    selectAccountTrades(trades, loginId).filter(trade => trade.status === 'OPEN');

/** Clear settled history for one account while retaining its open contracts and all other accounts. */
export const resetAccountTradeHistory = <T extends AccountScopedTrade>(trades: T[], loginId: string, maxRecords = 500): T[] => {
    if (!loginId) return trades.slice(0, maxRecords);
    const otherAccounts = trades.filter(trade => trade.accountLoginId !== loginId);
    const openContracts = selectOpenAccountTrades(trades, loginId);
    return [...otherAccounts, ...openContracts].slice(0, maxRecords);
};
