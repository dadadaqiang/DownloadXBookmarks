// DownloadXBookmarks — Utilities & Rate Limiting Constants

// ---- Rate Limiting ----
export const BASE_DELAY_MS = 2500;
export const JITTER_MIN = 0.7;
export const JITTER_MAX = 1.5;
export const MAX_RETRIES = 5;
export const COOLDOWN_MS = 300000; // 5 min cooldown on 429
export const MAX_CONSECUTIVE_EMPTY = 5;

// ---- Retryable HTTP status codes ----
export const RETRYABLE_STATUSES = new Set([429, 503, 502]);

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function jitteredDelay(baseMs = BASE_DELAY_MS) {
  const factor = JITTER_MIN + Math.random() * (JITTER_MAX - JITTER_MIN);
  return Math.round(baseMs * factor);
}

export function formatElapsed(ms) {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function formatNumber(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return String(n);
}

export function escapeCSV(str) {
  if (str == null) return '';
  str = String(str);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

export function escapeJSON(str) {
  // Handle U+2028 / U+2029 which break JSON
  return String(str).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}
