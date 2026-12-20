import { getAcademyProgress, sanitizeCompletedLessons, toggleLessonCompletion } from '../academy-progress.service';

describe('Academy progress', () => {
    const ids = ['market-foundations', 'contract-types', 'risk-controls'];

    it('sanitizes corrupt, unknown and duplicate saved lesson IDs', () => {
        expect(sanitizeCompletedLessons(['risk-controls', 'unknown', 'risk-controls', 4, null], ids)).toEqual(['risk-controls']);
        expect(sanitizeCompletedLessons({ completed: ids }, ids)).toEqual([]);
    });

    it('toggles completion without mutating the original list', () => {
        const current = ['market-foundations'];
        expect(toggleLessonCompletion(current, 'risk-controls')).toEqual(['market-foundations', 'risk-controls']);
        expect(toggleLessonCompletion(current, 'market-foundations')).toEqual([]);
        expect(current).toEqual(['market-foundations']);
    });

    it('calculates bounded progress and handles an empty course', () => {
        expect(getAcademyProgress(['a', 'b'], 4)).toBe(50);
        expect(getAcademyProgress(['a', 'b', 'c', 'd', 'e'], 4)).toBe(100);
        expect(getAcademyProgress([], 0)).toBe(0);
    });
});
