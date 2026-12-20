import { clearStoragePreservingKeys } from '../storage-migration.service';

describe('clearStoragePreservingKeys', () => {
    beforeEach(() => localStorage.clear());

    it('preserves only the explicitly allowlisted progress and version keys', () => {
        localStorage.setItem('bot_version', '1');
        localStorage.setItem('mrta.academy.completed.v1', JSON.stringify(['risk-controls']));
        localStorage.setItem('mrta.academy.quiz-passed.v1', JSON.stringify(['risk-controls']));
        localStorage.setItem('assassin-super-bots.configs', '{"stake":5}');
        localStorage.setItem('deriv.auth.token', 'sensitive-token');

        clearStoragePreservingKeys(localStorage, [
            'bot_version',
            'mrta.academy.completed.v1',
            'mrta.academy.quiz-passed.v1',
        ]);

        expect(localStorage.getItem('bot_version')).toBe('1');
        expect(localStorage.getItem('mrta.academy.completed.v1')).toBe(JSON.stringify(['risk-controls']));
        expect(localStorage.getItem('mrta.academy.quiz-passed.v1')).toBe(JSON.stringify(['risk-controls']));
        expect(localStorage.getItem('assassin-super-bots.configs')).toBeNull();
        expect(localStorage.getItem('deriv.auth.token')).toBeNull();
    });

    it('does not fail when allowlisted keys are absent', () => {
        localStorage.setItem('legacy-setting', 'stale');
        clearStoragePreservingKeys(localStorage, ['missing-key']);
        expect(localStorage.length).toBe(0);
    });
});
