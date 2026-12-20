import Cookies from 'js-cookie';
import { BOT_VERSION_CONFIG } from '@/constants/bot-version';
import { clearStoragePreservingKeys } from '@/services/storage-migration.service';

// These two keys contain non-sensitive learning progress and are safe to
// retain across bot-version resets. Trading settings, account state and tokens
// are deliberately cleared and must be re-established after an upgrade.
const PRESERVED_PROGRESS_KEYS = [
    'mrta.academy.completed.v1',
    'mrta.academy.quiz-passed.v1',
] as const;

/**
 * Clears application localStorage except for the version marker and
 * allowlisted Academy progress. Authentication and trading state are not kept.
 */
const clearLocalStorage = (): void => {
    try {
        clearStoragePreservingKeys(localStorage, [
            BOT_VERSION_CONFIG.STORAGE_KEY,
            ...PRESERVED_PROGRESS_KEYS,
        ]);
    } catch (error) {
        console.error('Error clearing localStorage:', error);
    }
};

/**
 * Clears all cookies for the current domain and parent domains
 */
const clearCookies = (): void => {
    try {
        const cookies = document.cookie.split(';');
        const domains = [`.${document.domain.split('.').slice(-2).join('.')}`, `.${document.domain}`, document.domain];
        const paths = ['/', window.location.pathname.split('/', 2)[1] || ''];

        cookies.forEach(cookie => {
            const cookieName = cookie.split('=')[0].trim();
            if (cookieName) {
                domains.forEach(domain => {
                    paths.forEach(path => {
                        Cookies.remove(cookieName, { domain, path });
                    });
                });
                Cookies.remove(cookieName);
            }
        });
    } catch (error) {
        console.error('Error clearing cookies:', error);
    }
};

/**
 * Sets the bot version in localStorage to prevent infinite clearing
 */
const setBotVersion = (): void => {
    try {
        localStorage.setItem(BOT_VERSION_CONFIG.STORAGE_KEY, BOT_VERSION_CONFIG.REQUIRED_VERSION.toString());
    } catch (error) {
        console.error('Error setting bot version:', error);
    }
};

/**
 * Checks if the current bot version matches the required version
 * @returns true if version matches or is not set, false if version is different
 */
const isVersionValid = (): boolean => {
    try {
        const currentVersion = localStorage.getItem(BOT_VERSION_CONFIG.STORAGE_KEY);
        if (currentVersion === null) return false;
        const versionNumber = parseInt(currentVersion, 10);
        return versionNumber === BOT_VERSION_CONFIG.REQUIRED_VERSION;
    } catch (error) {
        console.error('Error checking bot version:', error);
        return false;
    }
};

/**
 * Performs version check and clears storage if necessary.
 * Academy learning progress is retained; authentication and trading state are reset.
 */
export const performVersionCheck = (): void => {
    console.log('Performing bot version check...');

    if (!isVersionValid()) {
        console.log('Bot version mismatch or not set. Clearing application storage and cookies...');
        clearLocalStorage();
        clearCookies();
        setBotVersion();
        console.log('Storage reset and bot version set to:', BOT_VERSION_CONFIG.REQUIRED_VERSION);
    } else {
        console.log('Bot version is valid:', BOT_VERSION_CONFIG.REQUIRED_VERSION);
    }
};
