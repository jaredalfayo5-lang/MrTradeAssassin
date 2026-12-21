import React, { lazy, Suspense, useEffect, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useLocation, useNavigate } from 'react-router-dom';
import ChunkLoader from '@/components/loader/chunk-loader';
import { generateOAuthURL } from '@/components/shared';
import DesktopWrapper from '@/components/shared_ui/desktop-wrapper';
import Dialog from '@/components/shared_ui/dialog';
import MobileWrapper from '@/components/shared_ui/mobile-wrapper';
import Tabs from '@/components/shared_ui/tabs/tabs';
import TradeTypeConfirmationModal from '@/components/trade-type-confirmation-modal';
import TradingViewModal from '@/components/trading-view-chart/trading-view-modal';
import { DBOT_TABS, TAB_IDS } from '@/constants/bot-contents';
import { api_base, ApiHelpers, updateWorkspaceName } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { isDbotRTL } from '@/external/bot-skeleton/utils/workspace';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import {
    disableUrlParameterApplication,
    enableUrlParameterApplication,
    setupTradeTypeChangeListener,
} from '@/utils/blockly-url-param-handler';
import {
    checkAndShowTradeTypeModal,
    getModalState,
    handleTradeTypeCancel,
    handleTradeTypeConfirm,
    resetUrlParamProcessing,
    setModalStateChangeCallback,
} from '@/utils/trade-type-modal-handler';
import {
    LabelPairedChartLineCaptionRegularIcon,
    LabelPairedObjectsColumnCaptionRegularIcon,
    LabelPairedPuzzlePieceTwoCaptionBoldIcon,
} from '@deriv/quill-icons/LabelPaired';
import { LegacyGuide1pxIcon } from '@deriv/quill-icons/Legacy';
import { Localize, localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import RunPanel from '../../components/run-panel';
import ChartModal from '../chart/chart-modal';
import Dashboard from '../dashboard';
import RunStrategy from '../dashboard/run-strategy';
import './main.scss';

import FreeBots from '../free-bots';
import MarketScanner from '../market-scanner';
import TradeAssassinDigitIntelligence from '../trade-assassin-digit-intelligence';
const AssassinSuperBots = lazy(() => import('../assassin-super-bots'));

const ChartWrapper = lazy(() => import('../chart/chart-wrapper'));
const Tutorial = lazy(() => import('../tutorials'));

class AssassinSuperBotsErrorBoundary extends React.Component<
    React.PropsWithChildren,
    { hasError: boolean }
> {
    state = { hasError: false };

    static getDerivedStateFromError() {
        return { hasError: true };
    }

    componentDidCatch(error: Error, info: React.ErrorInfo) {
        console.error('Assassin Super Bots module failed to render:', error, info.componentStack);
    }

    render() {
        if (this.state.hasError) {
            return (
                <section role="alert" aria-live="assertive" style={{
                    margin: '1.2rem', padding: '1.6rem', borderRadius: '1rem',
                    border: '1px solid #8b3030', background: '#24151b', color: '#f7d7dc',
                }}>
                    <h2 style={{ marginTop: 0 }}>Assassin Super Bots could not load</h2>
                    <p>The rest of MrTradeAssassin is still available. Return to Dashboard, then reopen Assassin Super Bots. If the problem repeats, report it to support.</p>
                </section>
            );
        }
        return this.props.children;
    }
}

const AppWrapper = observer(() => {
    const { connectionStatus } = useApiBase();
    const { dashboard, load_modal, run_panel, quick_strategy, summary_card, blockly_store } = useStore();
    const { is_loading } = blockly_store;
    const {
        active_tab,
        active_tour,
        is_chart_modal_visible,
        is_trading_view_modal_visible,
        setActiveTab,
        setWebSocketState,
        setActiveTour,
        setTourDialogVisibility,
    } = dashboard;
    const { dashboard_strategies } = load_modal;
    const {
        is_dialog_open,
        is_drawer_open,
        dialog_options,
        onCancelButtonClick,
        onCloseDialog,
        onOkButtonClick,
        stopBot,
    } = run_panel;
    const { is_open } = quick_strategy;
    const { cancel_button_text, ok_button_text, title, message, dismissable, is_closed_on_cancel } = dialog_options as {
        [key: string]: string;
    };
    const { clear } = summary_card;
    const { DASHBOARD, BOT_BUILDER } = DBOT_TABS;
    const init_render = React.useRef(true);
    const hash = ['dashboard', 'bot_builder', 'chart', 'tutorial', 'free_bots', 'market_scanner', 'trade_assassin_digit_intelligence', 'assassin_super_bots'];
    const { isDesktop } = useDevice();
    const location = useLocation();
    const navigate = useNavigate();
    const [left_tab_shadow, setLeftTabShadow] = useState<boolean>(false);
    const [right_tab_shadow, setRightTabShadow] = useState<boolean>(false);
    const [pendingFreeBot, setPendingFreeBot] = useState<{ xml: string; name: string } | null>(null);
    // Receive a selected Free Bot and load its XML into the official Blockly workspace.
    React.useEffect(() => {
        const handleFreeBotImport = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            if (!detail?.source) return;
            setPendingFreeBot({ xml: detail.source, name: detail.name || 'Free Bot' });
            setActiveTab(BOT_BUILDER);
        };
        window.addEventListener('trade-assassin:inspect-import', handleFreeBotImport);
        return () => window.removeEventListener('trade-assassin:inspect-import', handleFreeBotImport);
    }, [setActiveTab, BOT_BUILDER]);

    React.useEffect(() => {
        if (!pendingFreeBot || active_tab !== BOT_BUILDER || is_loading) return;
        let attempts = 0;
        const timer = window.setInterval(() => {
            const BlocklyApi = (window as any).Blockly;
            const workspace = BlocklyApi?.derivWorkspace;
            attempts += 1;
            if (workspace && BlocklyApi?.utils?.xml?.textToDom && BlocklyApi?.Xml?.clearWorkspaceAndLoadFromXml) {
                try {
                    const xmlDom = BlocklyApi.utils.xml.textToDom(pendingFreeBot.xml);
                    const blockNodes = Array.from(xmlDom.getElementsByTagName("block")) as Element[];
                    if (!blockNodes.length) throw new Error("The selected XML contains no executable Blockly blocks.");
                    if (BlocklyApi.Blocks) {
                        const unknownTypes = Array.from(new Set(blockNodes.map(block => block.getAttribute("type") || "").filter(type => type && !BlocklyApi.Blocks[type])));
                        if (unknownTypes.length) throw new Error("Unsupported DBot block type(s): " + unknownTypes.slice(0, 6).join(", "));
                    }
                    // Use the same event-group convention as Deriv's saved-strategy loader.
                    // Several native Blockly blocks use this group to preserve imported
                    // duration, prediction and stake values while their dropdowns initialize.
                    BlocklyApi.Events?.setGroup?.('dbot-load');
                    try {
                        BlocklyApi.Xml.clearWorkspaceAndLoadFromXml(xmlDom, workspace);
                        workspace.strategy_to_load = pendingFreeBot.xml;
                        workspace.cleanUp?.();
                        workspace.clearUndo?.();
                    } finally {
                        BlocklyApi.Events?.setGroup?.(false);
                    }
                    window.dispatchEvent(new CustomEvent("trade-assassin:free-bot-load-success", { detail: { name: pendingFreeBot.name } }));
                    setPendingFreeBot(null);
                } catch (error) {
                    console.error('Unable to load Free Bot XML:', error);
                    window.dispatchEvent(new CustomEvent('trade-assassin:free-bot-load-error', { detail: { name: pendingFreeBot.name } }));
                    setPendingFreeBot(null);
                }
                window.clearInterval(timer);
            } else if (attempts >= 50) {
                window.clearInterval(timer);
                console.error('Blockly workspace did not become ready for the selected Free Bot.');
                window.dispatchEvent(new CustomEvent('trade-assassin:free-bot-load-error', { detail: { name: pendingFreeBot.name } }));
                setPendingFreeBot(null);
            }
        }, 100);
        return () => window.clearInterval(timer);
    }, [pendingFreeBot, active_tab, is_loading, BOT_BUILDER]);

    // Load an approved one-tick AI signal into native DBot Quick Strategy settings.
    // This prepares the workspace only; action EDIT prevents automatic execution.
    React.useEffect(() => {
        let cancelled = false;
        let retryTimer: ReturnType<typeof setTimeout> | undefined;
        const handleApprovedSignalLoad = (event: Event) => {
            const detail = (event as CustomEvent<{
                symbol?: string; contractType?: string; barrier?: string; predictedClass?: number;
            }>).detail || {};
            const symbol = String(detail.symbol || '');
            const contractType = String(detail.contractType || '').toUpperCase();
            const supported = ['CALL', 'PUT', 'DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD', 'DIGITMATCH', 'DIGITDIFF'];
            if (!symbol || !supported.includes(contractType)) {
                window.dispatchEvent(new CustomEvent('trade-assassin:approved-signal-load-result', { detail: { ok: false, message: 'The selected signal is missing a supported market or contract.' } }));
                return;
            }
            cancelled = false;
            setActiveTab(BOT_BUILDER);
            let attempts = 0;
            const prepareWorkspace = async () => {
                if (cancelled) return;
                attempts += 1;
                const BlocklyApi = (window as any).Blockly;
                const workspace = BlocklyApi?.derivWorkspace;
                const contracts = (ApiHelpers as any)?.instance?.contracts_for;
                if (!workspace || !contracts || !api_base.api || !api_base.is_authorized) {
                    if (attempts < 60) retryTimer = setTimeout(prepareWorkspace, 150);
                    else window.dispatchEvent(new CustomEvent('trade-assassin:approved-signal-load-result', { detail: { ok: false, message: 'DBot Builder or Deriv contract data did not become ready. Reconnect and try again.' } }));
                    return;
                }
                try {
                    const tradeTypes = await contracts.getTradeTypesForQuickStrategy(symbol, '');
                    let matchedTradeType: any = null;
                    for (const candidate of Array.isArray(tradeTypes) ? tradeTypes : []) {
                        const available = await contracts.getContractTypes(candidate.value);
                        if (Array.isArray(available) && available.some((item: any) => String(item.value).toUpperCase() === contractType)) {
                            matchedTradeType = candidate;
                            break;
                        }
                    }
                    if (!matchedTradeType) throw new Error('Deriv Quick Strategy does not offer ' + contractType + ' for ' + symbol + '.');
                    if (cancelled) return;
                    quick_strategy.setSelectedStrategy('MARTINGALE');
                    await quick_strategy.onSubmit({
                        symbol,
                        tradetype: String(matchedTradeType.value),
                        type: contractType,
                        durationtype: 't',
                        duration: 1,
                        stake: '1',
                        last_digit_prediction: Number(detail.barrier ?? detail.predictedClass ?? 0),
                        action: 'EDIT',
                        loss: '',
                        profit: '',
                        size: '1',
                        unit: '1',
                        growth_rate: '0.01',
                        tick_count: 0,
                        take_profit: 0,
                        boolean_tick_count: false,
                        max_stake: 10,
                        boolean_max_stake: false,
                    });
                    window.dispatchEvent(new CustomEvent('trade-assassin:approved-signal-load-result', { detail: { ok: true, message: 'Approved ' + contractType + ' signal loaded into native DBot Builder for ' + symbol + ' (1 tick). Review the blocks before running.' } }));
                } catch (error: any) {
                    window.dispatchEvent(new CustomEvent('trade-assassin:approved-signal-load-result', { detail: { ok: false, message: error?.message || 'Unable to load the approved signal into DBot Builder.' } }));
                }
            };
            void prepareWorkspace();
        };
        window.addEventListener('trade-assassin:load-approved-signal', handleApprovedSignalLoad);
        return () => {
            cancelled = true;
            if (retryTimer) clearTimeout(retryTimer);
            window.removeEventListener('trade-assassin:load-approved-signal', handleApprovedSignalLoad);
        };
    }, [quick_strategy, setActiveTab, BOT_BUILDER]);

    // Trade type modal state
    const [tradeTypeModalState, setTradeTypeModalState] = useState(getModalState());

    /**
     * Helper function to get modal props with enhanced type safety and clear documentation
     *
     * Props serve distinct purposes:
     * - current_trade_type: Technical identifier for API/internal use (format: "category/type")
     * - current_trade_type_display_name: Human-readable name for UI display
     *
     * This separation ensures proper data flow between technical systems and user interface
     */
    const getTradeTypeModalProps = () => {
        const { tradeTypeData } = tradeTypeModalState;

        return {
            is_visible: tradeTypeModalState.isVisible,
            trade_type_display_name: tradeTypeData?.displayName || '',

            // Technical identifier for internal/API use (e.g., "callput/callput")
            // Used by backend systems and technical integrations
            current_trade_type: tradeTypeData?.currentTradeType
                ? `${tradeTypeData.currentTradeType.tradeTypeCategory}/${tradeTypeData.currentTradeType.tradeType}`
                : 'N/A',

            // Human-readable display name for UI (e.g., "Rise/Fall")
            // Used for user-facing text and modal content
            current_trade_type_display_name: tradeTypeData?.currentTradeTypeDisplayName || 'N/A',

            onConfirm: handleTradeTypeConfirm,
            onCancel: handleTradeTypeCancel,
        };
    };

    let tab_value: number | string = active_tab;
    const GetHashedValue = (tab: number) => {
        tab_value = location.hash?.split('#')[1];
        if (!tab_value) return tab >= 0 && tab < hash.length ? tab : 0;
        const index = hash.indexOf(String(tab_value));
        return index >= 0 ? index : 0;
    };
    const active_hash_tab = GetHashedValue(active_tab);

    // Set up modal state change listener
    React.useEffect(() => {
        setModalStateChangeCallback(new_state => {
            setTradeTypeModalState(new_state);
        });
    }, [is_loading]);

    // Reset URL parameter processing when location changes
    React.useEffect(() => {
        resetUrlParamProcessing();
    }, [location.search]);

    React.useEffect(() => {
        const el_dashboard = document.getElementById('id-dbot-dashboard');
        const el_tutorial = document.getElementById('id-tutorials');

        const observer_dashboard = new window.IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setLeftTabShadow(false);
                    return;
                }
                setLeftTabShadow(true);
            },
            {
                root: null,
                threshold: 0.5, // set offset 0.1 means trigger if atleast 10% of element in viewport
            }
        );

        const observer_tutorial = new window.IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setRightTabShadow(false);
                    return;
                }
                setRightTabShadow(true);
            },
            {
                root: null,
                threshold: 0.5, // set offset 0.1 means trigger if atleast 10% of element in viewport
            }
        );
        if (el_dashboard) observer_dashboard.observe(el_dashboard);
        if (el_tutorial) observer_tutorial.observe(el_tutorial);
        return () => {
            observer_dashboard.disconnect();
            observer_tutorial.disconnect();
        };
    });

    React.useEffect(() => {
        if (connectionStatus !== CONNECTION_STATUS.OPENED) {
            const is_bot_running = document.getElementById('db-animation__stop-button') !== null;
            if (is_bot_running) {
                clear();
                stopBot();
                api_base.setIsRunning(false);
                setWebSocketState(false);
            }
        }
    }, [clear, connectionStatus, setWebSocketState, stopBot]);

    // Update tab shadows height to match bot builder height
    const updateTabShadowsHeight = () => {
        const botBuilderEl = document.getElementById('id-bot-builder');
        const leftShadow = document.querySelector('.tabs-shadow--left') as HTMLElement;
        const rightShadow = document.querySelector('.tabs-shadow--right') as HTMLElement;

        if (botBuilderEl && leftShadow && rightShadow) {
            const height = botBuilderEl.offsetHeight;
            leftShadow.style.height = `${height}px`;
            rightShadow.style.height = `${height}px`;
        }
    };

    React.useEffect(() => {
        let pollTimeoutId: ReturnType<typeof setTimeout> | null = null;

        // Handle URL trade type parameters when switching to Bot Builder tab
        if (active_tab === BOT_BUILDER) {
            // Use requestAnimationFrame to ensure Blockly workspace is fully initialized
            requestAnimationFrame(() => {
                // Disable automatic URL parameter application to prevent changes before modal
                disableUrlParameterApplication();

                // Set up listener for manual trade type changes (only once)
                setupTradeTypeChangeListener();

                // Create unified handler for both immediate and delayed execution
                const handleTradeTypeModal = () => {
                    checkAndShowTradeTypeModal(
                        // onConfirm: Changes are now handled by the modal component
                        () => {
                            // Re-enable URL parameter application for future parameters
                            enableUrlParameterApplication();
                        },
                        // onCancel: URL parameter removal is now handled by the modal component
                        () => {}
                    );
                };

                // Wait for Blockly to finish loading before checking for URL parameters
                if (!blockly_store.is_loading) {
                    // Blockly is loaded, but add longer delay to ensure workspace is fully initialized
                    // and trade type fields are populated
                    setTimeout(() => {
                        handleTradeTypeModal();
                    }, 500);
                } else {
                    // Blockly is still loading, wait for it to finish with optimized polling
                    let pollAttempts = 0;
                    const maxPollAttempts = 10; // Maximum 5 seconds (10 * 500ms) - optimized performance

                    const checkBlocklyLoaded = () => {
                        if (!blockly_store.is_loading) {
                            handleTradeTypeModal();
                            return; // Exit polling once loaded
                        }

                        if (pollAttempts < maxPollAttempts) {
                            pollAttempts++;
                            // Use 500ms intervals for better performance (5x improvement from 100ms)
                            pollTimeoutId = setTimeout(checkBlocklyLoaded, 500);
                        } else {
                            console.warn(
                                'Blockly loading timeout after 5 seconds - proceeding without URL parameter check'
                            );
                        }
                    };

                    checkBlocklyLoaded();
                }
            });
        }

        // Cleanup function to prevent memory leaks
        return () => {
            if (pollTimeoutId) {
                clearTimeout(pollTimeoutId);
                pollTimeoutId = null;
            }
        };
    }, [active_tab, is_loading]);

    React.useEffect(() => {
        // Run on mount and when active tab changes
        updateTabShadowsHeight();

        if (is_open) {
            setTourDialogVisibility(false);
        }
        if (init_render.current) {
            setActiveTab(Number(active_hash_tab));
            if (!isDesktop) handleTabChange(Number(active_hash_tab));
            init_render.current = false;
        } else {
            // Preserve URL parameters when navigating
            const currentSearch = window.location.search;
            navigate(`${currentSearch}#${hash[active_tab] || hash[0]}`);
        }
        if (active_tour !== '') {
            setActiveTour('');
        }

        // Prevent scrolling when tutorial tab is active (only on mobile)
        const mainElement = document.querySelector('.main__container');
        if (active_tab === DBOT_TABS.TUTORIAL && !isDesktop) {
            document.body.style.overflow = 'hidden';
            if (mainElement instanceof HTMLElement) {
                mainElement.classList.add('no-scroll');
            }
        } else {
            document.body.style.overflow = '';
            if (mainElement instanceof HTMLElement) {
                mainElement.classList.remove('no-scroll');
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active_tab]);

    React.useEffect(() => {
        const trashcan_init_id = setTimeout(() => {
            if (active_tab === BOT_BUILDER && Blockly?.derivWorkspace?.trashcan) {
                const trashcanY = window.innerHeight - 250;
                let trashcanX;
                if (is_drawer_open) {
                    trashcanX = isDbotRTL() ? 380 : window.innerWidth - 460;
                } else {
                    trashcanX = isDbotRTL() ? 20 : window.innerWidth - 100;
                }
                Blockly?.derivWorkspace?.trashcan?.setTrashcanPosition(trashcanX, trashcanY);
            }
        }, 100);

        return () => {
            clearTimeout(trashcan_init_id); // Clear the timeout on unmount
        };
        //eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active_tab, is_drawer_open]);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;
        if (dashboard_strategies.length > 0) {
            // Needed to pass this to the Callback Queue as on tab changes
            // document title getting override by 'Bot | Deriv' only
            timer = setTimeout(() => {
                updateWorkspaceName();
            });
        }
        return () => {
            if (timer) clearTimeout(timer);
        };
    }, [dashboard_strategies, active_tab]);

    const handleTabChange = React.useCallback(
        (tab_index: number) => {
            setActiveTab(tab_index);
            const el_id = TAB_IDS[tab_index];
            if (el_id) {
                const el_tab = document.getElementById(el_id);
                setTimeout(() => {
                    el_tab?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
                }, 10);
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [active_tab]
    );

    // [AI]
    const handleLoginGeneration = async () => {
        const oauthUrl = await generateOAuthURL();
        if (oauthUrl) {
            window.location.replace(oauthUrl);
        } else {
            console.error('Failed to generate OAuth URL');
        }
    };
    // [/AI]
    return (
        <React.Fragment>
            <div className='main'>
                <div
                    className={classNames('main__container', {
                        'main__container--active': active_tour && active_tab === DASHBOARD && !isDesktop,
                    })}
                >
                    <div>
                        {!isDesktop && left_tab_shadow && <span className='tabs-shadow tabs-shadow--left' />}{' '}
                        <Tabs active_index={active_tab} className='main__tabs' onTabItemClick={handleTabChange} is_scrollable top>
                            <div
                                label={
                                    <>
                                        <LabelPairedObjectsColumnCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Dashboard' />
                                    </>
                                }
                                id='id-dbot-dashboard'
                            >
                                <Dashboard handleTabChange={handleTabChange} />
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedPuzzlePieceTwoCaptionBoldIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Bot Builder' />
                                    </>
                                }
                                id='id-bot-builder'
                            />
                            <div
                                label={
                                    <>
                                        <LabelPairedChartLineCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Charts' />
                                    </>
                                }
                                id={
                                    is_chart_modal_visible || is_trading_view_modal_visible
                                        ? 'id-charts--disabled'
                                        : 'id-charts'
                                }
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading chart...')} />}
                                >
                                    <ChartWrapper show_digits_stats={false} />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LegacyGuide1pxIcon
                                            height='16px'
                                            width='16px'
                                            fill='var(--text-general)'
                                            className='icon-general-fill-g-path'
                                        />
                                        <Localize i18n_default_text='Tutorials' />
                                    </>
                                }
                                id='id-tutorials'
                            >
                                <div className='tutorials-wrapper'>
                                    <Suspense
                                        fallback={
                                            <ChunkLoader message={localize('Please wait, loading tutorials...')} />
                                        }
                                    >
                                        <Tutorial handleTabChange={handleTabChange} />
                                    </Suspense>
                                </div>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedPuzzlePieceTwoCaptionBoldIcon height='24px' width='24px' fill='var(--text-general)' />
                                        <Localize i18n_default_text='Free Bots' />
                                    </>
                                }
                                id='id-free-bots'
                            >
                                <FreeBots onOpenBuilder={() => handleTabChange(BOT_BUILDER)} onOpenHybridBots={() => handleTabChange(hash.indexOf('assassin_super_bots'))} />
                            </div>

                            <div
                                label={
                                    <>
                                        <LabelPairedChartLineCaptionRegularIcon height='24px' width='24px' fill='var(--text-general)' />
                                        <Localize i18n_default_text='AI Market Scanner' />
                                    </>
                                }
                                id='id-market-scanner'
                            >
                                <div className='market-scanner-tab-hint'>Automatic market intelligence is already running in the floating AI assistant. Open the AI circle to view live recommendations and entry explanations.</div>
                            </div>

                            <div
                                label={
                                    <>
                                        <LabelPairedChartLineCaptionRegularIcon height='24px' width='24px' fill='var(--text-general)' />
                                        <Localize i18n_default_text='Trade Assassin Digit Intelligence' />
                                    </>
                                }
                                id='id-trade-assassin-digit-intelligence'
                            >
                                <TradeAssassinDigitIntelligence />
                            </div>

                            <div
                                label={
                                    <>
                                        <LabelPairedChartLineCaptionRegularIcon height='24px' width='24px' fill='var(--text-general)' />
                                        <Localize i18n_default_text='Assassin Super Bots' />
                                    </>
                                }
                                id='id-assassin-super-bots'
                            >
                                <AssassinSuperBotsErrorBoundary key={active_tab}>
                                    <Suspense fallback={<ChunkLoader message={localize('Loading Assassin Super Bots...')} />}>
                                        <AssassinSuperBots />
                                    </Suspense>
                                </AssassinSuperBotsErrorBoundary>
                            </div>

                        </Tabs>
                        <MarketScanner isPageActive={active_tab === hash.indexOf('market_scanner')} onOpenScanner={() => handleTabChange(hash.indexOf('market_scanner'))} onCloseScanner={() => handleTabChange(0)} />
                        {!isDesktop && right_tab_shadow && <span className='tabs-shadow tabs-shadow--right' />}{' '}
                    </div>
                </div>
            </div>
            <DesktopWrapper>
                <div className='main__run-strategy-wrapper'>
                    <RunStrategy />
                    <RunPanel />
                </div>
                <ChartModal />
                <TradingViewModal />
            </DesktopWrapper>
            {/* Keep the mobile Run/Stop control mounted even while Quick Strategy is open. */}
            <MobileWrapper><RunPanel /></MobileWrapper>
            <Dialog
                cancel_button_text={cancel_button_text || localize('Cancel')}
                className='dc-dialog__wrapper--fixed'
                confirm_button_text={ok_button_text || localize('Ok')}
                has_close_icon
                is_mobile_full_width={false}
                is_visible={is_dialog_open}
                onCancel={onCancelButtonClick}
                onClose={onCloseDialog}
                onConfirm={onOkButtonClick || onCloseDialog}
                portal_element_id='modal_root'
                title={title}
                login={handleLoginGeneration}
                dismissable={dismissable} // Prevents closing on outside clicks
                is_closed_on_cancel={is_closed_on_cancel}
            >
                {message}
            </Dialog>

            {/* Trade Type Confirmation Modal */}
            {(() => {
                const modalProps = getTradeTypeModalProps();
                return (
                    <TradeTypeConfirmationModal
                        is_visible={modalProps.is_visible}
                        trade_type_display_name={modalProps.trade_type_display_name}
                        current_trade_type={modalProps.current_trade_type}
                        current_trade_type_display_name={modalProps.current_trade_type_display_name}
                        onConfirm={modalProps.onConfirm}
                        onCancel={modalProps.onCancel}
                    />
                );
            })()}
        </React.Fragment>
    );
});

export default AppWrapper;
