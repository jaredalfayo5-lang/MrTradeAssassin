import { addPassedQuiz, getAcademyProgress, isQuizAnswerCorrect, sanitizeCompletedLessons, sanitizePassedQuizzes, toggleLessonCompletion } from '../academy-progress.service';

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

    it('stores passed quizzes once and sanitizes restored quiz records', () => {
        expect(addPassedQuiz(['market-foundations'], 'risk-controls')).toEqual(['market-foundations', 'risk-controls']);
        expect(addPassedQuiz(['risk-controls'], 'risk-controls')).toEqual(['risk-controls']);
        expect(sanitizePassedQuizzes(['risk-controls', 'unknown', 'risk-controls'], ids)).toEqual(['risk-controls']);
    });

    it('accepts only the exact valid quiz answer index', () => {
        expect(isQuizAnswerCorrect(1, 1)).toBe(true);
        expect(isQuizAnswerCorrect(0, 1)).toBe(false);
        expect(isQuizAnswerCorrect(-1, 1)).toBe(false);
        expect(isQuizAnswerCorrect(1.5, 1)).toBe(false);
    });

    it('calculates bounded progress and handles an empty course', () => {
        expect(getAcademyProgress(['a', 'b'], 4)).toBe(50);
        expect(getAcademyProgress(['a', 'b', 'c', 'd', 'e'], 4)).toBe(100);
        expect(getAcademyProgress([], 0)).toBe(0);
    });
});
