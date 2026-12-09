import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { addComma, getCurrencyDisplayCode, getDecimalPlaces } from '@/components/shared';
import Text from '@/components/shared_ui/text';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import { isDemoAccount } from '@/utils/account-helpers';
import { Localize } from '@deriv-com/translations';
import { TAccountSwitcher } from './common/types';
import AccountInfoWrapper from './account-info-wrapper';
import './account-switcher.scss';

type TFormattedAccount = {
    loginid: string;
    currency: string;
    balance: string;
    isVirtual: boolean;
    isActive: boolean;
};

const AccountSwitcher = observer(({ activeAccount }: TAccountSwitcher) => {
    const [isOpen, setIsOpen] = useState(false);
    const [pendingRealAccount, setPendingRealAccount] = useState<TFormattedAccount | null>(null);
    const wrapperRef = useRef<HTMLDivElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});
    const { accountList, activeLoginid } = useApiBase();
    const { client, run_panel } = useStore() ?? {};

    const is_bot_running = run_panel?.is_running || api_base.is_running;
    const isSingleAccount = !accountList || accountList.length <= 1;

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            const target = e.target as Node;
            if (wrapperRef.current && !wrapperRef.current.contains(target) && !dropdownRef.current?.contains(target)) {
                setIsOpen(false);
                setPendingRealAccount(null);
            }
        };
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setIsOpen(false);
                setPendingRealAccount(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        const updateDropdownPosition = () => {
            const anchor = wrapperRef.current?.getBoundingClientRect();
            if (!anchor) return;
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const mobile = vw <= 767;
            const width = mobile ? Math.min(360, vw - 24) : Math.min(380, vw - 32);
            const left = mobile ? Math.max(12, Math.min(anchor.left, vw - width - 12)) : Math.max(16, Math.min(anchor.right - width, vw - width - 16));
            const top = Math.min(anchor.bottom + 10, Math.max(12, vh - 300));
            setDropdownStyle({ position: 'fixed', top, left, width, maxHeight: `calc(100dvh - ${top + 16}px)` });
        };
        updateDropdownPosition();
        window.addEventListener('resize', updateDropdownPosition);
        window.addEventListener('scroll', updateDropdownPosition, true);
        return () => {
            window.removeEventListener('resize', updateDropdownPosition);
            window.removeEventListener('scroll', updateDropdownPosition, true);
        };
    }, [isOpen]);

    const toggleDropdown = useCallback(() => {
        if (is_bot_running || isSingleAccount) return;
        setIsOpen(prev => !prev);
        setPendingRealAccount(null);
    }, [is_bot_running, isSingleAccount]);

    const handleAccountSelect = useCallback(
        (loginid: string) => {
            localStorage.setItem('active_loginid', loginid);
            client?.checkAndRegenerateWebSocket();
            setIsOpen(false);
            setPendingRealAccount(null);
        },
        [client]
    );

    const formattedAccounts = useMemo<TFormattedAccount[]>(() => {
        if (!accountList) return [];
        return accountList
            .map(account => ({
                loginid: account.loginid,
                currency: account.currency,
                balance: addComma(Number(account.balance ?? 0).toFixed(getDecimalPlaces(account.currency))),
                isVirtual: isDemoAccount(account.loginid),
                isActive: account.loginid === activeLoginid,
            }))
            .sort((a, b) => (a.isActive ? -1 : b.isActive ? 1 : 0));
    }, [accountList, activeLoginid]);

    if (!activeAccount) return null;

    const { currency, isVirtual, balance } = activeAccount;
    const showChevron = !isSingleAccount && !is_bot_running;

    const confirmRealAccount = () => {
        if (!pendingRealAccount || is_bot_running) return;
        handleAccountSelect(pendingRealAccount.loginid);
    };

    return (
        <div className='acc-info__wrapper' ref={wrapperRef}>
            <AccountInfoWrapper>
                <button
                    type='button'
                    role='button'
                    data-testid='dt_acc_info'
                    id='dt_core_account-info_acc-info'
                    aria-expanded={showChevron ? isOpen : undefined}
                    aria-haspopup={showChevron ? 'listbox' : undefined}
                    aria-label={showChevron ? 'Current account. Switch account' : 'Current account'}
                    className={classNames('acc-info', 'acc-info--account-button', {
                        'acc-info--is-virtual': isVirtual,
                        'acc-info--is-real': !isVirtual,
                        'acc-info--interactive': showChevron,
                    })}
                    onClick={toggleDropdown}
                    disabled={!showChevron}
                >
                    <span className='acc-info__status-dot' aria-hidden='true' />
                    <div className='acc-info__content'>
                        <div className='acc-info__account-type-header'>
                            <Text as='p' size='xs' className='acc-info__account-type'>
                                {isVirtual ? (
                                    <Localize i18n_default_text='Demo account' />
                                ) : (
                                    <Localize i18n_default_text='Real account' />
                                )}
                            </Text>
                        </div>
                        {(typeof balance !== 'undefined' || !currency) && (
                            <div className='acc-info__balance-section'>
                                <p
                                    data-testid='dt_balance'
                                    className={classNames('acc-info__balance', {
                                        'acc-info__balance--no-currency': !currency && !isVirtual,
                                    })}
                                >
                                    {!currency ? (
                                        <Localize i18n_default_text='No currency assigned' />
                                    ) : (
                                        `${balance} ${getCurrencyDisplayCode(currency)}`
                                    )}
                                </p>
                            </div>
                        )}
                    </div>
                    {showChevron && (
                        <span className='acc-info__switch-action'>
                            <span className='acc-info__switch-label'>SWITCH ACCOUNT</span>
                            <span
                                className={classNames('acc-info__select-arrow', {
                                    'acc-info__select-arrow--invert': isOpen,
                                })}
                                aria-hidden='true'
                            >
                                <svg width='12' height='12' viewBox='0 0 12 12' fill='none'>
                                    <path
                                        d='M2 4L6 8L10 4'
                                        stroke='currentColor'
                                        strokeWidth='1.8'
                                        strokeLinecap='round'
                                        strokeLinejoin='round'
                                    />
                                </svg>
                            </span>
                        </span>
                    )}
                </button>
            </AccountInfoWrapper>
            {isOpen && createPortal(
                <div ref={dropdownRef} className='acc-dropdown acc-dropdown--portal' style={dropdownStyle} role='listbox' aria-label='Choose trading account'>
                    <div className='acc-dropdown__heading'>SELECT TRADING ACCOUNT</div>
                    {formattedAccounts.map(account => (
                        <button
                            type='button'
                            key={account.loginid}
                            role='option'
                            aria-selected={account.isActive}
                            className={classNames('acc-dropdown__account', {
                                'acc-dropdown__account--selected': account.isActive,
                                'acc-dropdown__account--virtual': account.isVirtual,
                            })}
                            disabled={account.isActive || is_bot_running}
                            onClick={() => {
                                if (account.isActive) return;
                                if (!account.isVirtual) {
                                    setPendingRealAccount(account);
                                } else {
                                    handleAccountSelect(account.loginid);
                                }
                            }}
                        >
                            <span className='acc-dropdown__account-main'>
                                <span className={classNames('acc-dropdown__account-type', {
                                    'acc-dropdown__account-type--virtual': account.isVirtual,
                                })}>
                                    {account.isVirtual ? 'DEMO ACCOUNT' : 'REAL ACCOUNT'}
                                </span>
                                <span className='acc-dropdown__balance'>
                                    {account.currency
                                        ? `${account.balance} ${getCurrencyDisplayCode(account.currency)}`
                                        : 'No currency assigned'}
                                </span>
                            </span>
                            <span className='acc-dropdown__account-id'>{account.loginid}</span>
                            {account.isActive && <span className='acc-dropdown__active-tag'>CURRENT</span>}
                        </button>
                    ))}
                </div>,
                document.body
            )}
            {pendingRealAccount && (
                <div className='acc-live-confirm__backdrop' role='presentation' onMouseDown={event => {
                    if (event.target === event.currentTarget) setPendingRealAccount(null);
                }}>
                    <section
                        className='acc-live-confirm'
                        role='dialog'
                        aria-modal='true'
                        aria-labelledby='acc-live-confirm-title'
                        aria-describedby='acc-live-confirm-description'
                    >
                        <span className='acc-live-confirm__badge'>LIVE ACCOUNT</span>
                        <h2 id='acc-live-confirm-title'>Switch to real trading?</h2>
                        <p id='acc-live-confirm-description'>
                            You are selecting your Deriv real account ({pendingRealAccount.loginid}).
                            Trades placed while this account is active use real funds and can result in losses.
                        </p>
                        <div className='acc-live-confirm__account'>
                            <strong>{pendingRealAccount.balance} {getCurrencyDisplayCode(pendingRealAccount.currency)}</strong>
                            <span>Available account balance</span>
                        </div>
                        <div className='acc-live-confirm__actions'>
                            <button type='button' className='acc-live-confirm__cancel' onClick={() => setPendingRealAccount(null)}>
                                Cancel
                            </button>
                            <button type='button' className='acc-live-confirm__continue' onClick={confirmRealAccount}>
                                Confirm real account
                            </button>
                        </div>
                    </section>
                </div>
            )}
        </div>
    );
});

export default AccountSwitcher;
