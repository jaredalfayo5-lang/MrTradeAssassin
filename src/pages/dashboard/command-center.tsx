import React from 'react';
import { useApiBase } from '@/hooks/useApiBase';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { isConfirmedDemoAccount } from '@/utils/account-helpers';

type CommandCenterProps = {
    onOpenAlphaBot?: () => void;
};

const money = (value: number, currency: string) =>
    Number.isFinite(value) ? `${currency} ${value.toFixed(2)}` : 'Unavailable';

export default function CommandCenter({ onOpenAlphaBot }: CommandCenterProps) {
    const { authData, isAuthorized, connectionStatus } = useApiBase();
    const connected = connectionStatus === CONNECTION_STATUS.OPENED && isAuthorized;
    const demo = isAuthorized && isConfirmedDemoAccount(authData);
    const currency = authData?.currency || 'USD';
    const balance = Number(authData?.balance);

    return (
        <section className="mta-command" aria-labelledby="mta-command-title">
            <style>{`
                .mta-command{margin:0 auto 18px;max-width:1480px;padding:clamp(14px,2vw,22px);border:1px solid rgba(57,255,117,.2);border-radius:16px;color:#edf5ef;background:radial-gradient(ellipse at 90% 0%,rgba(57,255,117,.09),transparent 34%),linear-gradient(145deg,#101b16,#080f0b);font-family:Inter,system-ui,sans-serif}
                .mta-command__head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}.mta-command__eyebrow{color:#39ff75;font-size:10px;font-weight:900;letter-spacing:2px}.mta-command h2{margin:6px 0;font-size:clamp(19px,2.6vw,27px);letter-spacing:-.5px}.mta-command__sub{margin:0;color:#9eaf a2;font-size:12px;line-height:1.55;max-width:720px}
                .mta-command__status{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.mta-command__pill{padding:7px 10px;border-radius:30px;border:1px solid #3b5068;background:#152438;color:#c8d7e8;font-size:10px;font-weight:850}.mta-command__pill--good{border-color:#267b58;background:#123629;color:#8cf0bf}.mta-command__pill--warn{border-color:#856a2f;background:#332a18;color:#f3d48a}
                .mta-command__metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin-top:16px}.mta-command__metric{min-width:0;padding:14px;border:1px solid rgba(160,190,171,.14);border-radius:11px;background:rgba(16,29,20,.9)}.mta-command__metric span{display:block;color:#92a49a;font-size:10px;letter-spacing:.08em}.mta-command__metric strong{display:block;margin-top:7px;color:#f4f8fc;font-size:clamp(15px,2vw,21px);overflow-wrap:anywhere}.mta-command__note{margin:12px 0 0;color:#9eaf a2;font-size:11px;line-height:1.6}.mta-command__action{display:inline-flex;align-items:center;gap:8px;margin-top:15px;padding:10px 14px;border:1px solid rgba(57,255,117,.35);border-radius:8px;background:rgba(57,255,117,.08);color:#39ff75;font-size:11px;font-weight:900;letter-spacing:.08em;cursor:pointer}
                @media(max-width:600px){.mta-command{padding:12px}.mta-command__metrics{grid-template-columns:1fr}}
            `}</style>
            <div className="mta-command__head">
                <div>
                    <span className="mta-command__eyebrow">MRTRADEASSASSIN · ACCOUNT OVERVIEW</span>
                    <h2 id="mta-command-title">TRADING COMMAND CENTER</h2>
                    <p className="mta-command__sub">A read-only view of your authenticated Deriv account and Alpha Bot's current safety boundary. Automated bot performance from the retired Assassin Super Bots engine is no longer displayed here.</p>
                </div>
                <div className="mta-command__status">
                    <span className={`mta-command__pill ${connected ? 'mta-command__pill--good' : 'mta-command__pill--warn'}`}>{connected ? 'DERIV CONNECTED' : 'NOT CONNECTED'}</span>
                    <span className={`mta-command__pill ${demo ? 'mta-command__pill--good' : 'mta-command__pill--warn'}`}>{demo ? 'VERIFIED DEMO ACCOUNT' : isAuthorized ? 'REAL ACCOUNT · EXECUTION BLOCKED' : 'DEMO AUTHORIZATION REQUIRED'}</span>
                </div>
            </div>
            <div className="mta-command__metrics">
                <div className="mta-command__metric"><span>ACCOUNT BALANCE</span><strong>{isAuthorized ? money(balance, currency) : 'Sign in to view'}</strong></div>
                <div className="mta-command__metric"><span>ACCOUNT CURRENCY</span><strong>{isAuthorized ? currency : '—'}</strong></div>
                <div className="mta-command__metric"><span>ALPHA BOT EXECUTION</span><strong>LOCKED · DEMO ONLY</strong></div>
            </div>
            <p className="mta-command__note">Alpha Bot will remain unable to purchase contracts until demo identity, approved model availability, proposal pricing, server-side risk authorization, idempotent execution and contract reconciliation are verified. This account panel does not initiate trades.</p>
            <button type="button" className="mta-command__action" onClick={onOpenAlphaBot} disabled={!onOpenAlphaBot}>OPEN ALPHA BOT <span>↗</span></button>
        </section>
    );
}
