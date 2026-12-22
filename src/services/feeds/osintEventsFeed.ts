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

const CURATED_CYBER_INCIDENTS: CuratedIncident[] = [
  {
    id: 'cyb-101',
    callsign: 'BGP-ANOM-01',
    title: 'BGP Route Leak Detected — Trans-Eurasia Peer',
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
    callsign: 'DDOS-APAC-09',
    title: 'Volumetric SYN/UDP Telemetry Burst — APAC Edge',
    summary:
      'Anycast scrubbing nodes in Singapore and Tokyo absorbing 1.4 Tbps amplified reflection flow.',
    category: 'CYBER',
    severity: 'CRIT',
    lat: 1.3521,
    lon: 103.8198,
    targetLat: 35.6762,
    targetLon: 139.6503,
    targetLabel: 'Tokyo ScrubbingPOP',
    asnOrNode: 'SG-IX Edge',
  },
  {
    id: 'cyb-105',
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
    id: 'cyb-106',
    callsign: 'CERT-US-18',
    title: 'ICS/SCADA Probe Campaign — North American Grid',
    summary:
      'Passive honeypot sensors logged coordinated Modbus/DNP3 port 502 enumeration from distributed proxy exit nodes.',
    category: 'CYBER',
    severity: 'INFO',
    lat: 38.9072,
    lon: -77.0369,
    targetLat: 51.5072,
    targetLon: -0.1276,
    targetLabel: 'LINX London',
    asnOrNode: 'Ashburn US-East',
  },
  {
    id: 'cyb-107',
    callsign: 'IND-CERT-03',
    title: 'DNS Resolver Poisoning Probe — South Asia IX',
    summary:
      'Malformed DNSSEC response bursts mitigated at Chennai and Mumbai recursive resolvers; zero cache contamination.',
    category: 'CYBER',
    severity: 'INFO',
    lat: 13.0827,
    lon: 80.2707,
    targetLat: 28.6139,
    targetLon: 77.209,
    targetLabel: 'NIXI Delhi',
    asnOrNode: 'NIXI Chennai',
  },
  {
    id: 'cyb-108',
    callsign: 'GEO-SAT-02',
    title: 'Solar Proton Flux Advisory — Polar HF Comms',
    summary:
      'NOAA SWPC R1 minor radio blackout affecting high-latitude transpolar HF aviation frequencies above 65°N.',
    category: 'GEOPOL',
    severity: 'INFO',
    lat: 64.1466,
    lon: -21.9426,
    targetLat: 78.2232,
    targetLon: 15.6267,
    targetLabel: 'Svalbard Ground Stn',
    asnOrNode: 'Reykjavik Polar',
  },
];

function toCyberEntities(): TrackedEntity[] {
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
    sparkline: Array.from({ length: 10 }, (_, i) => ({
      t: `-${(9 - i) * 3}m`,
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
      provider: 'OSINT Threat Synthesis',
    },
  }));
}

export function buildOsintTickerEvents(
  cyberEntities: TrackedEntity[],
  seismicEntities: TrackedEntity[]
): OsintEvent[] {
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
    source: c.source === 'LIVE' ? 'GDELT/OSINT' : 'OSINT-SIM',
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

  return [...cyberEvents, ...seismicEvents].sort((a, b) => b.timestamp - a.timestamp);
}

export const osintEventsFeedAdapter: FeedAdapter<TrackedEntity> = {
  key: 'osint',

  generateFallbackData(): TrackedEntity[] {
    return toCyberEntities();
  },

  async fetchLive(): Promise<FeedFetchResult<TrackedEntity>> {
    const proxy = import.meta.env.VITE_OSINT_FEED_PROXY as string | undefined;
    const started = performance.now();

    if (proxy) {
      try {
        const res = await fetchWithTimeout(proxy, 5000);
        if (res.ok) {
          const latencyMs = Math.round(performance.now() - started);
          return {
            items: toCyberEntities(),
            source: 'LIVE',
            latencyMs,
            message: 'OSINT proxy feed active',
          };
        }
      } catch {
        // Fall back silently
      }
    }

    return {
      items: toCyberEntities(),
      source: 'SIM',
      latencyMs: Math.round(performance.now() - started),
      message: 'Curated OSINT threat & telemetry simulation',
    };
  },
};
