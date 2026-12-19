/// <reference types="vite/client" />

export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  activeChannel?: string;
}

interface ViteEnv {
  VITE_GEMINI_API_KEY?: string;
  VITE_GEMINI_BASE_URL?: string;
  VITE_GEMINI_MODEL?: string;
}

const PROVIDER_CONFIG_KEY = "pbr_provider_config";

export function saveProviderConfig(config: ProviderConfig): void {
  localStorage.setItem(PROVIDER_CONFIG_KEY, JSON.stringify(config));
}

export function loadProviderConfig(): ProviderConfig | null {
  const saved = localStorage.getItem(PROVIDER_CONFIG_KEY);
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch {
      return null;
    }
  }
  return null;
}

export function clearProviderConfig(): void {
  localStorage.removeItem(PROVIDER_CONFIG_KEY);
}

function getEnvConfig(): ProviderConfig {
  const env = ((import.meta as any).env as ViteEnv) || {};
  return {
    apiKey: env.VITE_GEMINI_API_KEY || process.env.GEMINI_API_KEY || "",
    baseUrl: env.VITE_GEMINI_BASE_URL || process.env.GEMINI_BASE_URL || "",
    model:
      env.VITE_GEMINI_MODEL ||
      process.env.GEMINI_MODEL ||
      "gemini-3.1-flash-image-preview",
  };
}

export const getProviderConfig = (): ProviderConfig => {
  const savedConfig = loadProviderConfig();
  if (savedConfig && savedConfig.apiKey) {
    return savedConfig;
  }
  return getEnvConfig();
};

export const isConfigured = (): boolean => {
  const config = getProviderConfig();
  return Boolean(config.apiKey);
};

export const AVAILABLE_MODELS = [
  { id: "gemini-3.1-flash-image-preview", name: "Gemini 3.1 Flash Image" },
  { id: "gpt-image-2", name: "GPT Image 2" },
] as const;

export type ModelId = (typeof AVAILABLE_MODELS)[number]["id"];

export interface UserPreferences {
  model: string;
  aspectRatio: string;
  imageSize: string;
  autoGenerate: boolean;
  concurrency: number;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  model: "gemini-3.1-flash-image-preview",
  aspectRatio: "auto",
  imageSize: "1K",
  autoGenerate: true,
  concurrency: 3,
};

const PREFERENCES_KEY = "pbr_preferences";

export function loadUserPreferences(): UserPreferences {
  const saved = localStorage.getItem(PREFERENCES_KEY);
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch {
      return DEFAULT_PREFERENCES;
    }
  }
  return DEFAULT_PREFERENCES;
}

export function saveUserPreferences(prefs: UserPreferences): void {
  localStorage.setItem(PREFERENCES_KEY, JSON.stringify(prefs));
}
