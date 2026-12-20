export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'clear'>;

/**
 * Clears browser storage while preserving only explicitly allowlisted,
 * non-authentication application progress keys.
 */
export const clearStoragePreservingKeys = (storage: StorageLike, keysToPreserve: readonly string[]): void => {
    const preserved = new Map<string, string>();
    keysToPreserve.forEach(key => {
        const value = storage.getItem(key);
        if (value !== null) preserved.set(key, value);
    });

    storage.clear();
    preserved.forEach((value, key) => storage.setItem(key, value));
};
