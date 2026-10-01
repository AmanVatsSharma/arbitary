import { create } from 'zustand';

export interface ExchangeConfig {
  id: string;
  name: string;
  apiKey: string;
  apiSecret: string;
  enabled: boolean;
}

export interface BotSettings {
  maxPositionUsd: number;
  minProfitThreshold: number;
  maxSlippageBps: number;
  pollIntervalMs: number;
  dryRun: boolean;
}

export interface UiSettings {
  currency: 'USD' | 'USDT';
  theme: 'light' | 'dark';
  locale: string;
}

export interface ArbState {
  exchanges: ExchangeConfig[];
  settings: BotSettings;
  ui: UiSettings;
  setExchange: (id: string, patch: Partial<ExchangeConfig>) => void;
  updateSettings: (patch: Partial<BotSettings>) => void;
  updateUi: (patch: Partial<UiSettings>) => void;
}

const DEFAULT_SETTINGS: BotSettings = {
  maxPositionUsd: 5_000,
  minProfitThreshold: 0.5,
  maxSlippageBps: 20,
  pollIntervalMs: 1_000,
  dryRun: true,
};

const DEFAULT_UI: UiSettings = {
  currency: 'USD',
  theme: 'light',
  locale: 'en',
};

export const useArbStore = create<ArbState>((set) => ({
  exchanges: [],
  settings: DEFAULT_SETTINGS,
  ui: DEFAULT_UI,
  setExchange: (id, patch) =>
    set((s) => ({
      exchanges: s.exchanges.map((ex) =>
        ex.id === id ? { ...ex, ...patch } : ex,
      ),
    })),
  updateSettings: (patch) =>
    set((s) => ({ settings: { ...s.settings, ...patch } })),
  updateUi: (patch) =>
    set((s) => ({ ui: { ...s.ui, ...patch } })),
}));
