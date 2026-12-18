/** Convert Deriv pip_size metadata to the decimal places used by quote.toFixed(). */
export function derivPipSizeToDecimals(value: unknown, fallback = 2): number {
    const pipSize = Number(value);
    if (!Number.isFinite(pipSize) || pipSize <= 0) return fallback;
    const decimals = Math.round(-Math.log10(pipSize));
    if (decimals >= 0 && decimals <= 10) {
        const expected = 10 ** -decimals;
        if (Math.abs(pipSize - expected) <= expected * 1e-8) return decimals;
    }
    // Accept callers that already hold a decimal-place count.
    if (Number.isInteger(pipSize) && pipSize >= 0 && pipSize <= 10) return pipSize;
    return fallback;
}
