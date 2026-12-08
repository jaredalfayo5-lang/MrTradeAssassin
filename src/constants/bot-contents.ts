type TTabsTitle = {
    [key: string]: string | number;
};

type TDashboardTabIndex = {
    [key: string]: number;
};

export const tabs_title: TTabsTitle = Object.freeze({
    WORKSPACE: 'Workspace',
    CHART: 'Chart',
});

export const DBOT_TABS: TDashboardTabIndex = Object.freeze({
    DASHBOARD: 0,
    MANUAL_TRADER: 1,
    BOT_BUILDER: 2,
    CHART: 3,
    TUTORIAL: 4,
    FREE_BOTS: 5,
    VOLATILITY_PROPHET: 6,
    PRO_ANALYSIS: 7,
});

export const MAX_STRATEGIES = 10;

export const TAB_IDS = ['id-dbot-dashboard', 'id-manual-trader', 'id-bot-builder', 'id-charts', 'id-tutorials', 'id-free-bots', 'id-volatility-prophet', 'id-pro-analysis'];

export const DEBOUNCE_INTERVAL_TIME = 500;
