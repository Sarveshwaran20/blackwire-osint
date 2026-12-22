import type { FeedKey } from '../../types/osint';

export interface FeedFetchResult<T> {
  items: T[];
  source: 'LIVE' | 'DEGRADED' | 'SIM' | 'ERROR';
  latencyMs: number;
  message?: string;
}

export interface FeedAdapter<T> {
  key: FeedKey;
  fetchLive: () => Promise<FeedFetchResult<T>>;
  generateFallbackData: () => T[];
}

export async function fetchWithTimeout(
  url: string,
  timeoutMs = 7000,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}
