import crypto from 'crypto';
import path from 'path';

export type AIProviderName = 'gemini' | 'deepseek';

const rawEnv = process.env;
const environment = (rawEnv.ENVIRONMENT || rawEnv.NODE_ENV || 'development').toLowerCase();

function parseBoolean(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined || val === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(val.toLowerCase());
}

function parseIntSafe(val: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

const rawProvider = (rawEnv.AI_PROVIDER || 'gemini').toLowerCase();
const aiProvider: AIProviderName = rawProvider === 'deepseek' ? 'deepseek' : 'gemini';

const geminiKey = rawEnv.GEMINI_API_KEY?.trim() || '';
const deepseekKey = rawEnv.DEEPSEEK_API_KEY?.trim() || '';

const fallbackEnabled = parseBoolean(rawEnv.AI_FALLBACK_ENABLED, false);
const rawFallbackProvider = (rawEnv.AI_FALLBACK_PROVIDER || '').toLowerCase();
const fallbackProvider: AIProviderName | null =
  fallbackEnabled && (rawFallbackProvider === 'gemini' || rawFallbackProvider === 'deepseek')
    ? rawFallbackProvider
    : null;

function sanitizeModelName(raw: string | undefined, fallback: string): string {
  const val = (raw || '').trim();
  if (!val) return fallback;
  // Defensively reject key-like tokens or invalid identifiers so secrets can never leak via /health
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(val)) return fallback;
  return val;
}

export const CONFIG = {
  environment,
  isProd: environment === 'production',
  port: parseIntSafe(rawEnv.PORT, 3000, 1, 65535),
  corsOrigins: (rawEnv.CORS_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  databasePath: path.resolve(process.cwd(), rawEnv.DATABASE_PATH || './data/khoj.sqlite'),
  privateStorageDir: path.resolve(process.cwd(), rawEnv.PRIVATE_STORAGE_DIR || './storage/private'),
  sessionSecret: rawEnv.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex'),
  enableDemoAccounts: parseBoolean(rawEnv.ENABLE_DEMO_ACCOUNTS, false),
  demoAccountPassword: rawEnv.DEMO_ACCOUNT_PASSWORD?.trim() || '',
  ai: {
    provider: aiProvider,
    timeoutMs: parseIntSafe(rawEnv.AI_TIMEOUT_MS, 45000, 5000, 120000),
    maxRetries: parseIntSafe(rawEnv.AI_MAX_RETRIES, 2, 0, 4),
    fallbackEnabled,
    fallbackProvider,
    fallbackModel: sanitizeModelName(rawEnv.AI_FALLBACK_MODEL, ''),
    gemini: {
      apiKey: geminiKey && geminiKey !== 'MY_GEMINI_API_KEY' ? geminiKey : '',
      model: sanitizeModelName(rawEnv.GEMINI_MODEL, 'gemini-helium'),
    },
    deepseek: {
      apiKey: deepseekKey,
      baseUrl: (rawEnv.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com').replace(/\/+$/, ''),
      model: sanitizeModelName(rawEnv.DEEPSEEK_MODEL, 'deepseek-chat'),
    },
  },
  maxUploadBytes: 5 * 1024 * 1024, // 5 MB
  allowedUploadMimes: new Set([
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'text/plain',
  ]),
} as const;
