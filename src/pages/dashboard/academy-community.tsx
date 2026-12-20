import React, { useEffect, useMemo, useState } from 'react';
import './academy-community.scss';
import { ACADEMY_QUIZ_STORAGE_KEY, ACADEMY_STORAGE_KEY, addPassedQuiz, getAcademyProgress, isQuizAnswerCorrect, sanitizeCompletedLessons, sanitizePassedQuizzes, toggleLessonCompletion } from '@/services/academy-progress.service';

type Lesson = { id: string; title: string; level: string; duration: string; summary: string; points: string[]; quiz: { question: string; options: string[]; correctIndex: number; explanation: string } };
const LESSONS: Lesson[] = [
    { id: 'market-foundations', title: 'Understand synthetic markets', level: 'FOUNDATIONS', duration: '5 min', summary: 'Learn what a quote, tick, volatility symbol and market session represent before selecting a strategy.', points: ['A tick is one observed price update; it is not a guaranteed trading opportunity.', 'Volatility indices are synthetic markets and do not follow real-world news or exchange hours.', 'Check the symbol and contract specification in Deriv before using a strategy.'], quiz: { question: 'What does one tick represent?', options: ['A guaranteed trade entry', 'One observed price update', 'The opening of a market session'], correctIndex: 1, explanation: 'A tick is simply one observed price update. It does not guarantee a trade opportunity.' } },
    { id: 'contract-types', title: 'Choose the correct contract', level: 'FOUNDATIONS', duration: '6 min', summary: 'Understand the difference between digit contracts and Rise/Fall before loading a bot.', points: ['Over/Under, Even/Odd and Matches/Differs are digit contracts with different payoff conditions.', 'Rise/Fall uses a directional Call or Put contract.', 'Confirm duration, barrier, stake and payout in the broker proposal before buying.'], quiz: { question: 'Which contract family uses Call and Put?', options: ['Rise/Fall', 'Even/Odd', 'Matches/Differs'], correctIndex: 0, explanation: 'Rise/Fall uses directional Call and Put contracts. Digit contracts use different conditions.' } },
    { id: 'risk-controls', title: 'Build a risk plan', level: 'ESSENTIAL', duration: '7 min', summary: 'Set limits before enabling automation and understand what local safeguards can and cannot protect.', points: ['Use demo funds while learning and keep the stake small.', 'Set a maximum stake and daily loss limit before arming a bot.', 'Local history-based limits are not broker-side guarantees and may not include trades placed elsewhere.'], quiz: { question: 'What is the limitation of a local daily-loss cap?', options: ['It blocks every trade on the Deriv account', 'It is a broker-side guarantee', 'It uses locally recorded bot settlements and may miss outside trades'], correctIndex: 2, explanation: 'The local guard only sees the bot settlements recorded in this browser. It is not a broker-side account-wide limit.' } },
    { id: 'model-authority', title: 'Read AI signal authority', level: 'ADVANCED', duration: '6 min', summary: 'Distinguish an approved model signal from a descriptive WATCH-only market observation.', points: ['Only an approved Hybrid Prediction Engine model may authorize Assassin Super Bots trades.', 'WATCH-only analysis is informational and must never be treated as an executable signal.', 'A confidence score is not a probability of profit or a promise of a winning trade.'], quiz: { question: 'What can authorize an Assassin Super Bots trade?', options: ['Any WATCH-only observation', 'An approved Hybrid Prediction Engine model signal', 'A high confidence score by itself'], correctIndex: 1, explanation: 'Only an approved Hybrid Prediction Engine model signal has trading authority. WATCH-only analysis is not executable.' } },
];

const AcademyCommunity = () => {
    const [completed, setCompleted] = useState<string[]>([]);
    const [expanded, setExpanded] = useState<string | null>(LESSONS[0].id);
    const [ready, setReady] = useState(false);
    const [passedQuizzes, setPassedQuizzes] = useState<string[]>([]);
    const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
    useEffect(() => {
        try {
            const saved = JSON.parse(window.localStorage.getItem(ACADEMY_STORAGE_KEY) || '[]');
            setCompleted(sanitizeCompletedLessons(saved, LESSONS.map(lesson => lesson.id)));
            const savedQuizzes = JSON.parse(window.localStorage.getItem(ACADEMY_QUIZ_STORAGE_KEY) || '[]');
            setPassedQuizzes(sanitizePassedQuizzes(savedQuizzes, LESSONS.map(lesson => lesson.id)));
        } catch { /* A corrupt progress record must not block the Academy. */ }
        setReady(true);
    }, []);
    const progress = useMemo(() => getAcademyProgress(completed, LESSONS.length), [completed]);
    const submitAnswer = (lesson: Lesson, selectedIndex: number) => {
        setSelectedAnswers(current => ({ ...current, [lesson.id]: selectedIndex }));
        if (!isQuizAnswerCorrect(selectedIndex, lesson.quiz.correctIndex)) return;
        setPassedQuizzes(current => {
            const next = addPassedQuiz(current, lesson.id);
            try { window.localStorage.setItem(ACADEMY_QUIZ_STORAGE_KEY, JSON.stringify(next)); } catch { /* The quiz remains passed for this session. */ }
            return next;
        });
    };
    const toggleComplete = (id: string) => {
        if (!passedQuizzes.includes(id)) return;
        const next = toggleLessonCompletion(completed, id);
        setCompleted(next);
        try { window.localStorage.setItem(ACADEMY_STORAGE_KEY, JSON.stringify(next)); } catch { /* Progress remains usable for this session. */ }
        window.dispatchEvent(new Event('mrta:academy-progress'));
    };
    return <section className='ta-academy' aria-labelledby='ta-academy-title' aria-busy={!ready}>
        <div className='ta-academy__header'>
            <div><span className='ta-academy__eyebrow'>MRTRADEASSASSIN LEARNING CENTER</span><h2 id='ta-academy-title'>ASSASSIN ACADEMY</h2><p>Practical lessons for understanding markets, contracts, risk controls and AI signal authority.</p></div>
            <div className='ta-academy__progress' role='progressbar' aria-label='Academy completion' aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><strong>{progress}%</strong><span>{ready ? `${completed.length} of ${LESSONS.length} lessons complete` : 'Restoring saved progress…'}</span><div className='ta-academy__track'><span style={{ width: `${progress}%` }} /></div></div>
        </div>
        <div className='ta-academy__lessons'>
            {LESSONS.map((lesson, index) => {
                const isComplete = completed.includes(lesson.id);
                const isExpanded = expanded === lesson.id;
                return <article className={`ta-academy__lesson ${isComplete ? 'is-complete' : ''}`} key={lesson.id}>
                    <button type='button' id={`ta-academy-toggle-${lesson.id}`} className='ta-academy__lesson-toggle' aria-expanded={isExpanded} aria-controls={`ta-academy-panel-${lesson.id}`} onClick={() => setExpanded(isExpanded ? null : lesson.id)}>
                        <span className='ta-academy__number'>{String(index + 1).padStart(2, '0')}</span>
                        <span className='ta-academy__lesson-copy'><strong>{lesson.title}</strong><small>{lesson.level} · {lesson.duration}</small></span>
                        <span className='ta-academy__lesson-state'>{isComplete ? 'COMPLETED' : isExpanded ? 'OPEN' : 'VIEW LESSON'}</span>
                    </button>
                    {isExpanded && <div id={`ta-academy-panel-${lesson.id}`} className='ta-academy__lesson-body' role='region' aria-labelledby={`ta-academy-toggle-${lesson.id}`}><p>{lesson.summary}</p><ul>{lesson.points.map(point => <li key={point}>{point}</li>)}</ul><div className='ta-academy__quiz'><strong>KNOWLEDGE CHECK</strong><p>{lesson.quiz.question}</p><div className='ta-academy__quiz-options' role='group' aria-label={`Answers for ${lesson.title}`}>{lesson.quiz.options.map((option, optionIndex) => <button type='button' key={option} aria-pressed={selectedAnswers[lesson.id] === optionIndex} disabled={!ready || passedQuizzes.includes(lesson.id)} onClick={() => submitAnswer(lesson, optionIndex)}>{option}</button>)}</div><p className={`ta-academy__quiz-feedback ${passedQuizzes.includes(lesson.id) ? 'is-correct' : selectedAnswers[lesson.id] !== undefined ? 'is-incorrect' : ''}`} role='status' aria-live='polite'>{passedQuizzes.includes(lesson.id) ? `Correct. ${lesson.quiz.explanation}` : selectedAnswers[lesson.id] !== undefined ? 'Not quite. Review the lesson and try again.' : 'Choose the best answer to unlock lesson completion.'}</p></div><button type='button' className='ta-academy__complete' disabled={!ready || !passedQuizzes.includes(lesson.id)} onClick={() => toggleComplete(lesson.id)}>{!ready ? 'LOADING PROGRESS…' : !passedQuizzes.includes(lesson.id) ? 'PASS KNOWLEDGE CHECK TO COMPLETE' : isComplete ? 'MARK AS NOT COMPLETE' : 'MARK LESSON COMPLETE'}</button></div>}
                </article>;
            })}
        </div>
        <p className='ta-academy__disclaimer'>Education only. Lessons do not provide financial advice, predict outcomes or guarantee trading results. Practice with a Deriv demo account.</p>
    </section>;
};

export default AcademyCommunity;
