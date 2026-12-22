export interface TrustedApiKeys {
  openskyClientId: string;
  openskyClientSecret: string;
  airlabsApiKey: string;
  aisstreamApiKey: string;
}

const STORAGE_KEY = 'bw_trusted_api_keys_v1';

function readStoredKeys(): Partial<TrustedApiKeys> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Partial<TrustedApiKeys>) : {};
  } catch {
    return {};
  }
}

export function getTrustedApiKeys(): TrustedApiKeys {
  const stored = readStoredKeys();
  const env = import.meta.env;
  return {
    openskyClientId: (stored.openskyClientId ?? env.VITE_OPENSKY_CLIENT_ID ?? '').trim(),
    openskyClientSecret: (stored.openskyClientSecret ?? env.VITE_OPENSKY_CLIENT_SECRET ?? '').trim(),
    airlabsApiKey: (stored.airlabsApiKey ?? env.VITE_AIRLABS_API_KEY ?? '').trim(),
    aisstreamApiKey: (stored.aisstreamApiKey ?? env.VITE_AISSTREAM_API_KEY ?? '').trim(),
  };
}

export function saveTrustedApiKeys(next: Partial<TrustedApiKeys>): TrustedApiKeys {
  const merged = { ...getTrustedApiKeys(), ...next };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore quota errors
  }
  return merged;
}
