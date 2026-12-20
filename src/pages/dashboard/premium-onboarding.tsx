import React, { useEffect, useState } from 'react';
import { DBOT_TABS } from '@/constants/bot-contents';

type Props = {
    isLoggedIn: boolean;
    isDemoAccount: boolean;
    onNavigate: (tab: number) => void;
};

const LESSON_KEY = 'mrta.academy.completed.v1';
const REQUIRED_LESSONS = ['market-foundations', 'contract-types', 'risk-controls', 'model-authority'];

const readAcademyCompletion = () => {
    try {
        const saved = JSON.parse(window.localStorage.getItem(LESSON_KEY) || '[]');
        return Array.isArray(saved) && REQUIRED_LESSONS.every(id => saved.includes(id));
    } catch {
        return false;
    }
};

export default function PremiumOnboarding({ isLoggedIn, isDemoAccount, onNavigate }: Props) {
    const [academyComplete, setAcademyComplete] = useState(readAcademyCompletion);
    useEffect(() => {
        const refresh = () => setAcademyComplete(readAcademyCompletion());
        window.addEventListener('mrta:academy-progress', refresh);
        window.addEventListener('storage', refresh);
        return () => {
            window.removeEventListener('mrta:academy-progress', refresh);
            window.removeEventListener('storage', refresh);
        };
    }, []);

    const steps = [
        { title: 'Connect your Deriv account', detail: 'Use the existing secure Deriv login and account selector.', complete: isLoggedIn, action: null, actionLabel: 'USE DERIV LOGIN' },
        { title: 'Select a demo account', detail: 'Keep practice separate from real-money trading. Super Bots reject live accounts.', complete: isLoggedIn && isDemoAccount, action: null, actionLabel: 'CHECK ACCOUNT MODE' },
        { title: 'Complete Assassin Academy', detail: 'Pass all four knowledge checks and review the risk controls.', complete: academyComplete, action: 'academy', actionLabel: 'VIEW ACADEMY' },
        { title: 'Inspect the live market scanner', detail: 'Understand approved signals versus WATCH-only observations.', complete: false, action: DBOT_TABS.MARKET_SCANNER, actionLabel: 'OPEN SCANNER' },
        { title: 'Configure your first bot', detail: 'Review stake, daily-loss and contract settings before arming a demo bot.', complete: false, action: DBOT_TABS.ASSASSIN_SUPER_BOTS, actionLabel: 'CONFIGURE BOTS' },
    ];

    const completed = steps.slice(0, 3).filter(step => step.complete).length;
    const progress = Math.round((completed / 3) * 100);

    return (
        <section className='mta-onboarding' aria-labelledby='mta-onboarding-title'>
            <div className='mta-onboarding__header'>
                <div>
                    <span className='mta-onboarding__eyebrow'>PREMIUM START EXPERIENCE</span>
                    <h2 id='mta-onboarding-title'>YOUR ASSASSIN LAUNCH SEQUENCE</h2>
                    <p>Set up your workspace in a safe order. Your progress is based on account state and completed Academy lessons.</p>
                </div>
                <div className='mta-onboarding__progress' role='progressbar' aria-label='Launch sequence progress' aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
                    <strong>{progress}%</strong><span>{completed} of 3 setup milestones</span>
                    <div><span style={{ width: progress + '%' }} /></div>
                </div>
            </div>
            <ol className='mta-onboarding__steps'>
                {steps.map((step, index) => (
                    <li className={step.complete ? 'is-complete' : ''} key={step.title}>
                        <span className='mta-onboarding__number' aria-hidden='true'>{step.complete ? '✓' : String(index + 1).padStart(2, '0')}</span>
                        <div className='mta-onboarding__copy'><strong>{step.title}</strong><span>{step.detail}</span></div>
                        {step.action !== null ? (
                            <button type='button' onClick={() => step.action === 'academy' ? document.getElementById('ta-academy-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) : onNavigate(step.action as number)}>{step.actionLabel}</button>
                        ) : (
                            <span className='mta-onboarding__state'>{step.complete ? 'VERIFIED' : step.actionLabel}</span>
                        )}
                    </li>
                ))}
            </ol>
            <p className='mta-onboarding__note'>No subscription or payment is required for this setup guide. Live-money execution remains blocked in Assassin Super Bots.</p>
        </section>
    );
}
