export interface Tick {
  epoch: number;
  quote: number;
  lastDigit: number;
  symbol: string;
  pipSize: number;
}

export interface Prediction {
  type: 'EVEN' | 'ODD' | 'OVER' | 'UNDER' | 'MATCHES' | 'DIFFERS' | 'RISE' | 'FALL';
  timeframe: '1 tick' | '2 ticks' | '3 ticks' | '4 ticks' | '5 ticks' | '6 ticks' | '7 ticks' | '8 ticks';
  confidence: number;
  entryTime: Date;
  strategy: string;
  entryStrategy: string;
  executionSteps: string[];
  bias: 'momentum' | 'reversal' | 'volatility' | 'time-based';
  expectedOutcome?: boolean;
  actualOutcome?: boolean;
  /** Predicted digit for MATCHES/DIFFERS contracts. */
  digit?: number;
}

export interface PatternStats {
  pattern: string;
  occurrences: number;
  wins: number;
  losses: number;
  winRate: number;
  avgConfidence: number;
}

export interface Settings {
  telegramEnabled: boolean;
  telegramChatId: string;
  telegramMinConfidence: number;
}

export interface Market {
  id: string;
  name: string;
  symbol: string;
}

export const MARKETS: Market[] = [
  { id: 'R_10', name: 'Volatility 10 Index', symbol: 'R_10' },
  { id: 'R_25', name: 'Volatility 25 Index', symbol: 'R_25' },
  { id: 'R_50', name: 'Volatility 50 Index', symbol: 'R_50' },
  { id: 'R_75', name: 'Volatility 75 Index', symbol: 'R_75' },
  { id: 'R_100', name: 'Volatility 100 Index', symbol: 'R_100' },
  { id: '1HZ10V', name: 'Volatility 10 (1s) Index', symbol: '1HZ10V' },
  { id: '1HZ25V', name: 'Volatility 25 (1s) Index', symbol: '1HZ25V' },
  { id: '1HZ50V', name: 'Volatility 50 (1s) Index', symbol: '1HZ50V' },
  { id: '1HZ75V', name: 'Volatility 75 (1s) Index', symbol: '1HZ75V' },
  { id: '1HZ100V', name: 'Volatility 100 (1s) Index', symbol: '1HZ100V' },
  { id: '1HZ15V', name: 'Volatility 15 (1s) Index', symbol: '1HZ15V' },
  { id: '1HZ30V', name: 'Volatility 30 (1s) Index', symbol: '1HZ30V' },
  { id: '1HZ90V', name: 'Volatility 90 (1s) Index', symbol: '1HZ90V' },
];

export const DEFAULT_SETTINGS: Settings = {
  telegramEnabled: false,
  telegramChatId: '',
  telegramMinConfidence: 65,
};

const TELEGRAM_SETTINGS_KEY = 'vp_telegram_settings_v1';

export const loadPersistedSettings = (): Settings => {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(TELEGRAM_SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      telegramEnabled: parsed.telegramEnabled ?? DEFAULT_SETTINGS.telegramEnabled,
      telegramChatId: parsed.telegramChatId ?? DEFAULT_SETTINGS.telegramChatId,
      telegramMinConfidence: parsed.telegramMinConfidence ?? DEFAULT_SETTINGS.telegramMinConfidence,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
};

export const persistSettings = (settings: Settings) => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      TELEGRAM_SETTINGS_KEY,
      JSON.stringify({
        telegramEnabled: settings.telegramEnabled,
        telegramChatId: settings.telegramChatId,
        telegramMinConfidence: settings.telegramMinConfidence,
      }),
    );
  } catch {
    // ignore
  }
};
