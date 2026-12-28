import type { OsintEvent, TrackedEntity } from '../../types/osint';
import { fetchWithTimeout, type FeedAdapter, type FeedFetchResult } from './types';

interface CuratedIncident {
  id: string;
  callsign: string;
  title: string;
  summary: string;
  category: OsintEvent['category'];
  severity: 'INFO' | 'ELEV' | 'CRIT';
  lat: number;
  lon: number;
  targetLat: number;
  targetLon: number;
  targetLabel: string;
  asnOrNode: string;
}

const COUNTRY_HUBS: Record<string, { lat: number; lon: number; label: string }> = {
  US: { lat: 39.04, lon: -77.49, label: 'US Ashburn IX' },
  DE: { lat: 50.11, lon: 8.68, label: 'Frankfurt DE-CIX' },
  NL: { lat: 52.37, lon: 4.9, label: 'Amsterdam AMS-IX' },
  GB: { lat: 51.51, lon: -0.13, label: 'London LINX' },
  FR: { lat: 48.86, lon: 2.35, label: 'Paris IX' },
  RU: { lat: 55.75, lon: 37.62, label: 'Moscow MSK-IX' },
  CN: { lat: 31.23, lon: 121.47, label: 'Shanghai Edge' },
  HK: { lat: 22.32, lon: 114.17, label: 'HKIX' },
  SG: { lat: 1.35, lon: 103.82, label: 'SGIX Singapore' },
  JP: { lat: 35.68, lon: 139.65, label: 'Tokyo JPIX' },
  IN: { lat: 19.08, lon: 72.88, label: 'Mumbai NIXI' },
  BR: { lat: -23.55, lon: -46.63, label: 'Sao Paulo IX.br' },
  AU: { lat: -33.87, lon: 151.21, label: 'Sydney Equinix' },
  CA: { lat: 43.65, lon: -79.38, label: 'Toronto TorIX' },
  UA: { lat: 50.45, lon: 30.52, label: 'Kyiv DTEL-IX' },
  PL: { lat: 52.23, lon: 21.01, label: 'Warsaw PLIX' },
  TR: { lat: 41.01, lon: 28.98, label: 'Istanbul IX' },
  KR: { lat: 37.57, lon: 126.98, label: 'Seoul KINX' },
};

const CURATED_CYBER_INCIDENTS: CuratedIncident[] = [
  {
    id: 'cyb-101',
    callsign: 'BGP-ANOM-01',
    title: 'BGP Route Leak Watch — Trans-Eurasia Peer',
    summary:
      'AS-path divergence observed across Tier-1 Frankfurt exchange peering fabric; automated RPKI validation flagged 18 prefixes.',
    category: 'CYBER',
    severity: 'CRIT',
    lat: 50.1109,
    lon: 8.6821,
    targetLat: 40.7128,
    targetLon: -74.006,
    targetLabel: 'NYC IXP Core',
    asnOrNode: 'DE-CIX Frankfurt',
  },
  {
    id: 'cyb-102',
    callsign: 'GNSS-INT-04',
    title: 'L1/L2 GNSS Signal Interference Corridor',
    summary:
      'Elevated GPS/Galileo SNR degradation reported by commercial airframes transiting Eastern Mediterranean FIR.',
    category: 'AEROSPACE',
    severity: 'ELEV',
    lat: 34.8,
    lon: 33.2,
    targetLat: 37.98,
    targetLon: 23.72,
    targetLabel: 'Athens FIR Relay',
    asnOrNode: 'E-MED RF Monitor',
  },
  {
    id: 'cyb-103',
    callsign: 'SUBSEA-07',
    title: 'Subsea Cable Latency Spike — Red Sea Segment',
    summary:
      'RTT variance +42ms across Suez-Aden subsea optical trunk; traffic rerouting via Cape terrestrial backup.',
    category: 'CYBER',
    severity: 'ELEV',
    lat: 21.4858,
    lon: 39.1925,
    targetLat: 19.076,
    targetLon: 72.8777,
    targetLabel: 'Mumbai Landing',
    asnOrNode: 'Jeddah CLS-2',
  },
  {
    id: 'cyb-104',
    callsign: 'AIS-DARK-12',
    title: 'AIS Transponder Gap Advisory — Malacca Approaches',
    summary:
      'Two VLCC hulls ceased Class-A AIS broadcast for 4h20m while maintaining radar track along eastbound TSS.',
    category: 'MARITIME',
    severity: 'ELEV',
    lat: 2.85,
    lon: 100.9,
    targetLat: 1.26,
    targetLon: 103.82,
    targetLabel: 'PSA Maritime Ops',
    asnOrNode: 'Malacca VTS',
  },
  {
    id: 'cyb-105',
    callsign: 'IND-CERT-03',
    title: 'DNS Resolver Probe — South Asia IX',
    summary:
      'Malformed DNSSEC query bursts mitigated at Chennai and Mumbai recursive resolvers; zero cache contamination.',
    category: 'CYBER',
    severity: 'INFO',
    lat: 13.0827,
    lon: 80.2707,
    targetLat: 28.6139,
    targetLon: 77.209,
    targetLabel: 'NIXI Delhi',
    asnOrNode: 'NIXI Chennai',
  },
];

function toCuratedEntities(): TrackedEntity[] {
  const now = Date.now();
  return CURATED_CYBER_INCIDENTS.map((item, idx) => ({
    id: item.id,
    layer: 'cyber',
    callsign: item.callsign,
    subtitle: `${item.asnOrNode} · ${item.category}`,
    classification: item.severity === 'CRIT' ? 'THREAT' : 'INFRA',
    severity: item.severity,
    status:
      item.severity === 'CRIT'
        ? 'CRITICAL'
        : item.severity === 'ELEV'
          ? 'ELEVATED'
          : 'ACTIVE',
    lat: item.lat,
    lon: item.lon,
    altitude: 0,
    heading: 0,
    speed: item.severity === 'CRIT' ? 98 : item.severity === 'ELEV' ? 64 : 32,
    speedUnit: 'km/h',
    arcTarget: {
      lat: item.targetLat,
      lon: item.targetLon,
      label: item.targetLabel,
    },
    sparkline: Array.from({ length: 8 }, (_, i) => ({
      t: `-${(7 - i) * 3}m`,
      value: Math.round(40 + Math.sin(i * 0.8 + idx) * 28 + (item.severity === 'CRIT' ? 35 : 10)),
    })),
    timestamp: now - idx * 280_000,
    source: 'SIM',
    metadata: {
      title: item.title,
      summary: item.summary,
      originNode: item.asnOrNode,
      targetNode: item.targetLabel,
      category: item.category,
      provider: 'OSINT Baseline Synthesis',
    },
  }));
}

let cachedOsintResult: { timestamp: number; data: FeedFetchResult<TrackedEntity> } | null = null;

interface NoaaSwpcAlert {
  product_id?: string;
  issue_datetime?: string;
  message?: string;
}

interface FeodoC2Entry {
  ip_address?: string;
  port?: number;
  status?: string;
  hostname?: string;
  as_number?: number;
  as_name?: string;
  country?: string;
  malware?: string;
  last_online?: string;
}

export function buildOsintTickerEvents(
  cyberEntities: TrackedEntity[],
  seismicEntities: TrackedEntity[],
  aviationEntities: TrackedEntity[] = []
): OsintEvent[] {
  const squawkEvents: OsintEvent[] = [];
  for (let i = 0; i < aviationEntities.length; i++) {
    const a = aviationEntities[i];
    const sq = a.metadata.emergencySquawk as string | undefined;
    if (!sq) continue;
    const label = String(a.metadata.emergencyLabel ?? 'TRANSPONDER ALERT');
    const altFt = Math.round(a.altitude * 3.28084).toLocaleString();
    squawkEvents.push({
      id: `ev-sq-${a.id}-${sq}`,
      title: `SQUAWK ${sq}: ${a.callsign} — ${label}`,
      summary: `${a.subtitle} · ${altFt} ft · ${Math.round(a.speed)} kts`,
      category: 'AEROSPACE',
      severity: 'CRIT',
      lat: a.lat,
      lon: a.lon,
      timestamp: a.timestamp,
      source: String(a.metadata.provider ?? 'ADS-B'),
      entityId: a.id,
    });
  }

  const cyberEvents: OsintEvent[] = cyberEntities.map((c) => ({
    id: `ev-${c.id}`,
    title: String(c.metadata.title ?? c.callsign),
    summary: String(c.metadata.summary ?? c.subtitle),
    category: (c.metadata.category as OsintEvent['category']) ?? 'CYBER',
    severity: c.severity,
    lat: c.lat,
    lon: c.lon,
    targetLat: c.arcTarget?.lat,
    targetLon: c.arcTarget?.lon,
    timestamp: c.timestamp,
    source: c.source === 'LIVE' ? String(c.metadata.provider ?? 'LIVE-OSINT') : 'OSINT-SIM',
    entityId: c.id,
  }));

  const seismicEvents: OsintEvent[] = seismicEntities
    .filter((s) => (s.magnitude ?? 0) >= 4.0 || s.id.startsWith('eonet-'))
    .slice(0, 12)
    .map((s) => ({
      id: `ev-${s.id}`,
      title: String(s.metadata.title ?? `${s.callsign} — ${s.subtitle}`),
      summary: `${s.subtitle} (${s.source === 'LIVE' ? 'Verified Public Feed' : 'Simulated Hazard'})`,
      category: s.id.startsWith('eonet-') ? 'EONET' : 'SEISMIC',
      severity: s.severity,
      lat: s.lat,
      lon: s.lon,
      timestamp: s.timestamp,
      source: String(s.metadata.provider ?? 'USGS'),
      entityId: s.id,
    }));

  return [...squawkEvents, ...cyberEvents, ...seismicEvents].sort(
    (a, b) => b.timestamp - a.timestamp
  );
}

export const osintEventsFeedAdapter: FeedAdapter<TrackedEntity> = {
  key: 'osint',

  generateFallbackData(): TrackedEntity[] {
    return toCuratedEntities();
  },

  async fetchLive(): Promise<FeedFetchResult<TrackedEntity>> {
    const now = Date.now();
    if (cachedOsintResult && now - cachedOsintResult.timestamp < 60_000) {
      return cachedOsintResult.data;
    }

    const started = performance.now();
    const liveItems: TrackedEntity[] = [];

    const feodoUrl = import.meta.env.DEV
      ? '/api/feodo/ipblocklist_recommended.json'
      : 'https://feodotracker.abuse.ch/downloads/ipblocklist_recommended.json';

    const [swpcRes, feodoRes] = await Promise.all([
      fetchWithTimeout('https://services.swpc.noaa.gov/products/alerts.json', 6000).catch(() => null),
      fetchWithTimeout(feodoUrl, 6000).catch(() => null),
    ]);

    // 1. Live NOAA Space Weather Prediction Center Alerts (Solar / Geomagnetic / HF Comms)
    if (swpcRes && swpcRes.ok) {
      try {
        const alerts = (await swpcRes.json()) as NoaaSwpcAlert[];
        const polarAnchors = [
          { lat: 64.15, lon: -21.94, label: 'Reykjavik Polar', tLat: 78.22, tLon: 15.63, tLabel: 'Svalbard KSAT' },
          { lat: 64.84, lon: -147.72, label: 'Fairbanks NOAA CDA', tLat: 69.65, tLon: 18.96, tLabel: 'Tromso Polar' },
          { lat: 40.01, lon: -105.27, label: 'Boulder SWPC', tLat: 76.53, tLon: -68.7, tLabel: 'Thule HF Relay' },
        ];

        for (let i = 0; i < Math.min(6, alerts.length); i++) {
          const a = alerts[i];
          const msg = (a.message ?? '').replace(/\r/g, ' ').replace(/\s+/g, ' ').trim();
          const watchLine =
            msg.match(/(WARNING|WATCH|ALERT|SUMMARY):\s*([^\n]+)/i)?.[0] ??
            `NOAA Space Weather ${a.product_id ?? 'ALERT'}`;
          const isHigh = /G[3-5]|R[3-5]|S[3-5]|WARNING/i.test(msg);
          const anchor = polarAnchors[i % polarAnchors.length];
          const ts = a.issue_datetime ? Date.parse(a.issue_datetime.replace(' ', 'T') + 'Z') : now;

          liveItems.push({
            id: `cyb-swpc-${a.product_id ?? i}-${i}`,
            layer: 'cyber',
            callsign: `SWPC-${a.product_id ?? `ALT${i}`}`,
            subtitle: `${anchor.label} · SPACE WX`,
            classification: 'SCI',
            severity: isHigh ? 'CRIT' : 'ELEV',
            status: isHigh ? 'CRITICAL' : 'ELEVATED',
            lat: anchor.lat + i * 0.4,
            lon: anchor.lon,
            altitude: 0,
            heading: 0,
            speed: isHigh ? 88 : 54,
            speedUnit: 'km/h',
            arcTarget: { lat: anchor.tLat, lon: anchor.tLon, label: anchor.tLabel },
            sparkline: [
              { t: '-15m', value: 45 },
              { t: '-10m', value: 62 },
              { t: 'NOW', value: isHigh ? 92 : 68 },
            ],
            timestamp: Number.isNaN(ts) ? now : ts,
            source: 'LIVE',
            metadata: {
              title: watchLine.slice(0, 88),
              summary: msg.slice(0, 220),
              category: 'AEROSPACE',
              productId: a.product_id,
              issuedUtc: a.issue_datetime,
              provider: 'NOAA SWPC',
            },
          });
        }
      } catch {
        // Ignore malformed alert payload
      }
    }

    // 2. Live Abuse.ch Feodo Tracker Botnet C2 Nodes
    if (feodoRes && feodoRes.ok) {
      try {
        const ct = feodoRes.headers.get('content-type') ?? '';
        if (ct.includes('json')) {
          const list = (await feodoRes.json()) as FeodoC2Entry[];
          for (let i = 0; i < Math.min(24, list.length); i++) {
            const c2 = list[i];
            if (!c2.ip_address) continue;
            const hub = COUNTRY_HUBS[c2.country ?? 'US'] ?? COUNTRY_HUBS.US;
            const jitterLat = ((i % 5) - 2) * 0.45;
            const jitterLon = (((i * 3) % 5) - 2) * 0.45;
            liveItems.push({
              id: `cyb-feodo-${c2.ip_address}`,
              layer: 'cyber',
              callsign: `C2-${(c2.malware ?? 'BOT').toUpperCase().slice(0, 10)}-${i + 1}`,
              subtitle: `${c2.ip_address}:${c2.port ?? 443} · AS${c2.as_number ?? 'N/A'}`,
              classification: 'THREAT',
              severity: 'CRIT',
              status: 'CRITICAL',
              lat: hub.lat + jitterLat,
              lon: hub.lon + jitterLon,
              altitude: 0,
              heading: 0,
              speed: 96,
              speedUnit: 'km/h',
              arcTarget: { lat: 50.11, lon: 8.68, label: 'CERT / Scrubbing IX' },
              sparkline: [
                { t: '-10m', value: 82 },
                { t: '-5m', value: 94 },
                { t: 'NOW', value: 98 },
              ],
              timestamp: now - i * 180_000,
              source: 'LIVE',
              metadata: {
                title: `Active Botnet C2 (${c2.malware ?? 'Unknown'}) — ${c2.ip_address}`,
                summary: `Observed online on port ${c2.port ?? 443} (${c2.as_name ?? 'ASN'}) in ${c2.country ?? 'Unknown'}; last seen ${c2.last_online ?? 'recently'}.`,
                category: 'CYBER',
                ip: c2.ip_address,
                port: c2.port,
                asn: c2.as_number ? `AS${c2.as_number}` : undefined,
                asName: c2.as_name,
                malware: c2.malware,
                country: c2.country,
                provider: 'Abuse.ch Feodo Tracker',
              },
            });
          }
        }
      } catch {
        // Ignore non-JSON response
      }
    }

    const latencyMs = Math.round(performance.now() - started);
    const hasLive = liveItems.length > 0;
    const items = hasLive ? liveItems : toCuratedEntities();

    const result: FeedFetchResult<TrackedEntity> = {
      items,
      source: hasLive ? 'LIVE' : 'SIM',
      latencyMs,
      message: hasLive
        ? `Live NOAA SWPC + Abuse.ch C2 (${liveItems.length} live nodes)`
        : 'Curated OSINT threat & telemetry simulation',
    };
    cachedOsintResult = { timestamp: now, data: result };
    return result;
  },
};
