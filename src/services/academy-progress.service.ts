export const ACADEMY_STORAGE_KEY = 'mrta.academy.completed.v1';

export const sanitizeCompletedLessons = (value: unknown, validLessonIds: readonly string[]): string[] => {
    if (!Array.isArray(value)) return [];
    const valid = new Set(validLessonIds);
    return Array.from(new Set(value.filter((id): id is string => typeof id === 'string' && valid.has(id))));
};

export const toggleLessonCompletion = (completed: readonly string[], lessonId: string): string[] =>
    completed.includes(lessonId) ? completed.filter(id => id !== lessonId) : [...completed, lessonId];

export const getAcademyProgress = (completed: readonly string[], totalLessons: number): number =>
    totalLessons > 0 ? Math.round((Math.min(completed.length, totalLessons) / totalLessons) * 100) : 0;
