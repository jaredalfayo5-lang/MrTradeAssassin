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
    BOT_BUILDER: 1,
    CHART: 2,
    TUTORIAL: 3,
    FREE_BOTS: 4,
    MARKET_SCANNER: 5,
    ASSASSIN_SUPER_BOTS: 6,
    VOLATILITY_PROPHET: 7,
});

export const MAX_STRATEGIES = 10;

export const TAB_IDS = ['id-dbot-dashboard', 'id-bot-builder', 'id-charts', 'id-tutorials', 'id-free-bots', 'id-market-scanner', 'id-assassin-super-bots', 'id-volatility-prophet'];

export const DEBOUNCE_INTERVAL_TIME = 500;
