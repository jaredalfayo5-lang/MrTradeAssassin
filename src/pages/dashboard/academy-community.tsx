import React, { useEffect, useMemo, useState } from 'react';
import './academy-community.scss';
import { ACADEMY_STORAGE_KEY, getAcademyProgress, sanitizeCompletedLessons, toggleLessonCompletion } from '@/services/academy-progress.service';

type Lesson = { id: string; title: string; level: string; duration: string; summary: string; points: string[] };
const LESSONS: Lesson[] = [
    { id: 'market-foundations', title: 'Understand synthetic markets', level: 'FOUNDATIONS', duration: '5 min', summary: 'Learn what a quote, tick, volatility symbol and market session represent before selecting a strategy.', points: ['A tick is one observed price update; it is not a guaranteed trading opportunity.', 'Volatility indices are synthetic markets and do not follow real-world news or exchange hours.', 'Check the symbol and contract specification in Deriv before using a strategy.'] },
    { id: 'contract-types', title: 'Choose the correct contract', level: 'FOUNDATIONS', duration: '6 min', summary: 'Understand the difference between digit contracts and Rise/Fall before loading a bot.', points: ['Over/Under, Even/Odd and Matches/Differs are digit contracts with different payoff conditions.', 'Rise/Fall uses a directional Call or Put contract.', 'Confirm duration, barrier, stake and payout in the broker proposal before buying.'] },
    { id: 'risk-controls', title: 'Build a risk plan', level: 'ESSENTIAL', duration: '7 min', summary: 'Set limits before enabling automation and understand what local safeguards can and cannot protect.', points: ['Use demo funds while learning and keep the stake small.', 'Set a maximum stake and daily loss limit before arming a bot.', 'Local history-based limits are not broker-side guarantees and may not include trades placed elsewhere.'] },
    { id: 'model-authority', title: 'Read AI signal authority', level: 'ADVANCED', duration: '6 min', summary: 'Distinguish an approved model signal from a descriptive WATCH-only market observation.', points: ['Only an approved Hybrid Prediction Engine model may authorize Assassin Super Bots trades.', 'WATCH-only analysis is informational and must never be treated as an executable signal.', 'A confidence score is not a probability of profit or a promise of a winning trade.'] },
];

const AcademyCommunity = () => {
    const [completed, setCompleted] = useState<string[]>([]);
    const [expanded, setExpanded] = useState<string | null>(LESSONS[0].id);
    const [ready, setReady] = useState(false);
    useEffect(() => {
        try {
            const saved = JSON.parse(window.localStorage.getItem(ACADEMY_STORAGE_KEY) || '[]');
            setCompleted(sanitizeCompletedLessons(saved, LESSONS.map(lesson => lesson.id)));
        } catch { /* A corrupt progress record must not block the Academy. */ }
        setReady(true);
    }, []);
    const progress = useMemo(() => getAcademyProgress(completed, LESSONS.length), [completed]);
    const toggleComplete = (id: string) => {
        setCompleted(current => {
            const next = toggleLessonCompletion(current, id);
            try { window.localStorage.setItem(ACADEMY_STORAGE_KEY, JSON.stringify(next)); } catch { /* Progress remains usable for this session. */ }
            return next;
        });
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
                    {isExpanded && <div id={`ta-academy-panel-${lesson.id}`} className='ta-academy__lesson-body' role='region' aria-labelledby={`ta-academy-toggle-${lesson.id}`}><p>{lesson.summary}</p><ul>{lesson.points.map(point => <li key={point}>{point}</li>)}</ul><button type='button' className='ta-academy__complete' disabled={!ready} onClick={() => toggleComplete(lesson.id)}>{!ready ? 'LOADING PROGRESS…' : isComplete ? 'MARK AS NOT COMPLETE' : 'MARK LESSON COMPLETE'}</button></div>}
                </article>;
            })}
        </div>
        <p className='ta-academy__disclaimer'>Education only. Lessons do not provide financial advice, predict outcomes or guarantee trading results. Practice with a Deriv demo account.</p>
    </section>;
};

export default AcademyCommunity;
