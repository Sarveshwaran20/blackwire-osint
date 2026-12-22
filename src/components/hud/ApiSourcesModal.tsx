import { useEffect, useState } from 'react';
import { Check, KeyRound, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { getTrustedApiKeys, saveTrustedApiKeys } from '../../services/apiConfig';
import { triggerLiveFeedReconnect } from '../../services/feeds/useFeedEngine';
import { useOsintStore } from '../../store/useOsintStore';

export function ApiSourcesModal() {
  const open = useOsintStore((s) => s.sourcesModalOpen);
  const setOpen = useOsintStore((s) => s.setSourcesModalOpen);
  const feedHealth = useOsintStore((s) => s.feedHealth);

  const [openskyClientId, setOpenskyClientId] = useState('');
  const [openskyClientSecret, setOpenskyClientSecret] = useState('');
  const [airlabsApiKey, setAirlabsApiKey] = useState('');
  const [aisstreamApiKey, setAisstreamApiKey] = useState('');
  const [reconnecting, setReconnecting] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!open) return;
    const keys = getTrustedApiKeys();
    setOpenskyClientId(keys.openskyClientId);
    setOpenskyClientSecret(keys.openskyClientSecret);
    setAirlabsApiKey(keys.airlabsApiKey);
    setAisstreamApiKey(keys.aisstreamApiKey);
    setSavedNotice(false);
  }, [open]);

  if (!open) return null;

  const handleSaveAndReconnect = async (e: React.FormEvent) => {
    e.preventDefault();
    saveTrustedApiKeys({
      openskyClientId,
      openskyClientSecret,
      airlabsApiKey,
      aisstreamApiKey,
    });
    setReconnecting(true);
    setSavedNotice(true);
    try {
      await triggerLiveFeedReconnect();
    } finally {
      setReconnecting(false);
    }
  };

  const feeds = [
    {
      key: 'aviation' as const,
      title: 'AVIATION ADS-B',
      upstream: 'OpenSky Network + adsb.fi + adsb.lol (+ optional AirLabs)',
    },
    {
      key: 'satellites' as const,
      title: 'ORBITAL NORAD',
      upstream: 'CelesTrak NORAD GP + TLE API + SGP4',
    },
    {
      key: 'maritime' as const,
      title: 'MARITIME AIS',
      upstream: 'Finnish Digitraffic Open AIS (+ optional AISStream.io WS)',
    },
    {
      key: 'seismic' as const,
      title: 'SEISMIC / NATURAL',
      upstream: 'USGS Earthquake GeoJSON + NASA EONET',
    },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4 pointer-events-auto">
      <div className="w-full max-w-xl hud-panel rounded-[2px] border border-[#2C3E52] overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-[#18212C] flex items-center justify-between">
          <div className="flex items-center gap-2 font-mono-tac text-[11px] tracking-[0.14em] text-[#D8E2EC]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#00D084]" />
            <span>TRUSTED LIVE DATA SOURCES & API KEYS</span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-[#64768A] hover:text-[#D8E2EC] p-0.5"
            title="Close"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-3.5 space-y-3.5 max-h-[82vh] overflow-y-auto">
          {/* Active Upstream Status */}
          <div className="space-y-1.5">
            <div className="font-mono-tac text-[9px] uppercase tracking-[0.14em] text-[#64768A]">
              VERIFIED UPSTREAM TELEMETRY (ZERO SYNTHETIC FALLBACK)
            </div>
            <div className="divide-y divide-[#18212C] border border-[#18212C] rounded-[2px] bg-[#06090D]">
              {feeds.map((item) => {
                const health = feedHealth[item.key];
                const dotColor =
                  health.status === 'LIVE'
                    ? 'bg-[#00D084]'
                    : health.status === 'ERROR'
                      ? 'bg-[#E5484D]'
                      : 'bg-[#E59F28]';
                return (
                  <div key={item.key} className="px-2.5 py-2 space-y-0.5">
                    <div className="flex items-center justify-between font-mono-tac text-[10px]">
                      <span className="flex items-center gap-1.5 text-[#D8E2EC]">
                        <span className={`w-1.5 h-1.5 rounded-[1px] ${dotColor}`} />
                        <span>{item.title}</span>
                      </span>
                      <span className="text-[#8FA1B5] tabular-nums">
                        {health.status} · {health.entityCount.toLocaleString()} TRACKS ·{' '}
                        {health.latencyMs}ms
                      </span>
                    </div>
                    <div className="font-mono-tac text-[9px] text-[#64768A] pl-3">
                      {health.message || item.upstream}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Optional API Keys */}
          <form onSubmit={handleSaveAndReconnect} className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="font-mono-tac text-[9px] uppercase tracking-[0.14em] text-[#64768A] flex items-center gap-1.5">
                <KeyRound className="w-3 h-3 text-[#38BDF8]" />
                <span>OPTIONAL TRUSTED API KEYS (STORED LOCALLY IN BROWSER)</span>
              </div>
              {savedNotice && (
                <span className="font-mono-tac text-[9px] text-[#00D084] flex items-center gap-1">
                  <Check className="w-3 h-3" />
                  SAVED
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="block font-mono-tac text-[9px] text-[#8FA1B5]">
                  AISSTREAM.IO API KEY (GLOBAL SHIPS)
                </span>
                <input
                  type="password"
                  value={aisstreamApiKey}
                  onChange={(e) => setAisstreamApiKey(e.target.value)}
                  placeholder="Free key from aisstream.io"
                  className="w-full bg-[#06090D] border border-[#18212C] focus:border-[#38BDF8] rounded-[2px] px-2 py-1 font-mono-tac text-[10px] text-[#D8E2EC] placeholder:text-[#4F6073] focus:outline-none"
                />
              </label>

              <label className="space-y-1">
                <span className="block font-mono-tac text-[9px] text-[#8FA1B5]">
                  AIRLABS API KEY (COMMERCIAL ROUTES)
                </span>
                <input
                  type="password"
                  value={airlabsApiKey}
                  onChange={(e) => setAirlabsApiKey(e.target.value)}
                  placeholder="Optional key from airlabs.co"
                  className="w-full bg-[#06090D] border border-[#18212C] focus:border-[#38BDF8] rounded-[2px] px-2 py-1 font-mono-tac text-[10px] text-[#D8E2EC] placeholder:text-[#4F6073] focus:outline-none"
                />
              </label>

              <label className="space-y-1">
                <span className="block font-mono-tac text-[9px] text-[#8FA1B5]">
                  OPENSKY OAUTH2 CLIENT ID
                </span>
                <input
                  type="text"
                  value={openskyClientId}
                  onChange={(e) => setOpenskyClientId(e.target.value)}
                  placeholder="OpenSky client_id"
                  className="w-full bg-[#06090D] border border-[#18212C] focus:border-[#38BDF8] rounded-[2px] px-2 py-1 font-mono-tac text-[10px] text-[#D8E2EC] placeholder:text-[#4F6073] focus:outline-none"
                />
              </label>

              <label className="space-y-1">
                <span className="block font-mono-tac text-[9px] text-[#8FA1B5]">
                  OPENSKY OAUTH2 CLIENT SECRET
                </span>
                <input
                  type="password"
                  value={openskyClientSecret}
                  onChange={(e) => setOpenskyClientSecret(e.target.value)}
                  placeholder="OpenSky client_secret"
                  className="w-full bg-[#06090D] border border-[#18212C] focus:border-[#38BDF8] rounded-[2px] px-2 py-1 font-mono-tac text-[10px] text-[#D8E2EC] placeholder:text-[#4F6073] focus:outline-none"
                />
              </label>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="font-mono-tac text-[9px] text-[#64768A]">
                Without keys: OpenSky + adsb.fi + adsb.lol + CelesTrak + Digitraffic remain active.
              </span>
              <button
                type="submit"
                disabled={reconnecting}
                className="px-3 py-1 rounded-[2px] border border-[#00D084]/60 bg-[#00D084]/10 hover:bg-[#00D084]/20 font-mono-tac text-[10px] text-[#00D084] flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${reconnecting ? 'animate-spin' : ''}`} />
                <span>{reconnecting ? 'RECONNECTING...' : 'SAVE & RECONNECT'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
