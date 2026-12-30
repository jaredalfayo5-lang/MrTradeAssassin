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
    TRADE_ASSASSIN_DIGIT_INTELLIGENCE: 6,
    ALPHA_BOT: 7,
});

export const MAX_STRATEGIES = 10;

export const TAB_IDS = ['id-dbot-dashboard', 'id-bot-builder', 'id-charts', 'id-tutorials', 'id-free-bots', 'id-market-scanner', 'id-trade-assassin-digit-intelligence', 'id-alpha-bot'];

export const DEBOUNCE_INTERVAL_TIME = 500;
