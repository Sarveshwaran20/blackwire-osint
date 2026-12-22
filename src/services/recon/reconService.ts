import type { ReconResult, TrackedEntity } from '../../types/osint';
import { parseCoordinateInput } from '../../utils/coordinates';
import { STRATEGIC_LOCATIONS } from '../../utils/constants';
import { fetchWithTimeout } from '../feeds/types';

function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const KNOWN_INFRA_NODES: Record<
  string,
  { lat: number; lon: number; city: string; country: string; asn: string; org: string }
> = {
  '1.1.1.1': {
    lat: -33.8688,
    lon: 151.2093,
    city: 'Sydney (Anycast Edge)',
    country: 'Australia',
    asn: 'AS13335',
    org: 'Cloudflare, Inc.',
  },
  '8.8.8.8': {
    lat: 37.4056,
    lon: -122.0775,
    city: 'Mountain View',
    country: 'United States',
    asn: 'AS15169',
    org: 'Google LLC',
  },
  '9.9.9.9': {
    lat: 37.8715,
    lon: -122.273,
    city: 'Berkeley',
    country: 'United States',
    asn: 'AS19281',
    org: 'Quad9',
  },
};

const IPV4_REGEX = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const DOMAIN_REGEX = /^(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$/;

async function lookupIpGeolocation(ip: string): Promise<{
  lat: number;
  lon: number;
  city: string;
  country: string;
  asn: string;
  org: string;
  source: 'LIVE' | 'SIM';
  raw: Record<string, unknown>;
}> {
  const token = import.meta.env.VITE_IPINFO_TOKEN as string | undefined;

  if (token) {
    try {
      const res = await fetchWithTimeout(
        `https://ipinfo.io/${encodeURIComponent(ip)}?token=${encodeURIComponent(token)}`,
        5000
      );
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const loc = typeof data.loc === 'string' ? data.loc.split(',') : [];
        const lat = Number.parseFloat(loc[0] ?? '0');
        const lon = Number.parseFloat(loc[1] ?? '0');
        if (!Number.isNaN(lat) && !Number.isNaN(lon)) {
          return {
            lat,
            lon,
            city: String(data.city ?? 'Unknown'),
            country: String(data.country ?? 'Unknown'),
            asn: String(data.org ?? '').split(' ')[0] || 'N/A',
            org: String(data.org ?? 'Unknown ASN'),
            source: 'LIVE',
            raw: data,
          };
        }
      }
    } catch {
      // Try public ipwho.is below
    }
  }

  try {
    const res = await fetchWithTimeout(`https://ipwho.is/${encodeURIComponent(ip)}`, 5500);
    if (res.ok) {
      const data = (await res.json()) as {
        success?: boolean;
        latitude?: number;
        longitude?: number;
        city?: string;
        country?: string;
        connection?: { asn?: number; org?: string; isp?: string };
      };
      if (data.success !== false && typeof data.latitude === 'number' && typeof data.longitude === 'number') {
        return {
          lat: data.latitude,
          lon: data.longitude,
          city: data.city ?? 'Unknown',
          country: data.country ?? 'Unknown',
          asn: data.connection?.asn ? `AS${data.connection.asn}` : 'N/A',
          org: data.connection?.org || data.connection?.isp || 'Public Network',
          source: 'LIVE',
          raw: data as unknown as Record<string, unknown>,
        };
      }
    }
  } catch {
    // Fallback below
  }

  if (KNOWN_INFRA_NODES[ip]) {
    const known = KNOWN_INFRA_NODES[ip];
    return { ...known, source: 'SIM', raw: { ...known, mode: 'offline-known-cache' } };
  }

  const h = hashStr(ip);
  const loc = STRATEGIC_LOCATIONS[h % STRATEGIC_LOCATIONS.length];
  return {
    lat: loc.lat,
    lon: loc.lon,
    city: loc.name,
    country: loc.country,
    asn: `AS${10000 + (h % 52000)}`,
    org: 'Simulated BGP Autonomous System',
    source: 'SIM',
    raw: { ip, mode: 'deterministic-fallback', hub: loc.name },
  };
}

export async function runReconLookup(rawQuery: string): Promise<ReconResult> {
  const query = rawQuery.trim();
  const now = Date.now();

  // 1. Coordinate lookup
  const coords = parseCoordinateInput(query);
  if (coords) {
    return {
      id: `recon-${now}`,
      query,
      type: 'COORDS',
      lat: coords.lat,
      lon: coords.lon,
      city: 'Operator Watchpoint',
      country: 'WGS84 Geodetic Fix',
      asn: 'LOCAL-FIX',
      org: 'Manual Coordinate Plot',
      timestamp: now,
      source: 'LIVE',
      raw: { lat: coords.lat, lon: coords.lon, datum: 'WGS84' },
    };
  }

  // 2. IPv4 lookup
  if (IPV4_REGEX.test(query)) {
    const geo = await lookupIpGeolocation(query);
    return {
      id: `recon-${now}`,
      query,
      type: 'IP',
      lat: geo.lat,
      lon: geo.lon,
      city: geo.city,
      country: geo.country,
      asn: geo.asn,
      org: geo.org,
      timestamp: now,
      source: geo.source,
      raw: geo.raw,
    };
  }

  // 3. Domain lookup (DNS-over-HTTPS + RDAP + IP geolocation)
  const cleanDomain = query.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
  if (DOMAIN_REGEX.test(cleanDomain)) {
    const dnsRecords: Array<{ type: string; value: string }> = [];
    let resolvedIp: string | null = null;
    let rdapInfo: ReconResult['rdap'];
    let liveSource: 'LIVE' | 'SIM' = 'SIM';

    try {
      const dnsRes = await fetchWithTimeout(
        `https://dns.google/resolve?name=${encodeURIComponent(cleanDomain)}&type=A`,
        5000
      );
      if (dnsRes.ok) {
        const dnsJson = (await dnsRes.json()) as {
          Answer?: Array<{ type: number; data: string }>;
        };
        for (const ans of dnsJson.Answer ?? []) {
          if (ans.type === 1) {
            dnsRecords.push({ type: 'A', value: ans.data });
            if (!resolvedIp) resolvedIp = ans.data;
          } else if (ans.type === 5) {
            dnsRecords.push({ type: 'CNAME', value: ans.data });
          }
        }
        if (dnsRecords.length > 0) liveSource = 'LIVE';
      }
    } catch {
      // Fallback below
    }

    try {
      const rdapRes = await fetchWithTimeout(
        `https://rdap.org/domain/${encodeURIComponent(cleanDomain)}`,
        5000
      );
      if (rdapRes.ok) {
        const rdapJson = (await rdapRes.json()) as {
          status?: string[];
          events?: Array<{ eventAction?: string; eventDate?: string }>;
          entities?: Array<{ vcardArray?: [string, Array<[string, unknown, string, string]>] }>;
        };
        const regEvent = rdapJson.events?.find((e) => e.eventAction === 'registration');
        rdapInfo = {
          status: rdapJson.status?.slice(0, 3),
          created: regEvent?.eventDate?.slice(0, 10),
          registrar: 'RDAP Registry Verified',
        };
        liveSource = 'LIVE';
      }
    } catch {
      // Optional RDAP
    }

    const ipToLocate = resolvedIp ?? '8.8.8.8';
    const geo = resolvedIp
      ? await lookupIpGeolocation(ipToLocate)
      : (() => {
          const h = hashStr(cleanDomain);
          const loc = STRATEGIC_LOCATIONS[h % STRATEGIC_LOCATIONS.length];
          return {
            lat: loc.lat,
            lon: loc.lon,
            city: loc.name,
            country: loc.country,
            asn: `AS${13000 + (h % 40000)}`,
            org: 'Simulated DNS Edge',
            source: 'SIM' as const,
            raw: { domain: cleanDomain, mode: 'offline-fallback' },
          };
        })();

    if (dnsRecords.length === 0) {
      dnsRecords.push({ type: 'A (SIM)', value: '198.51.100.' + (hashStr(cleanDomain) % 240) });
    }

    return {
      id: `recon-${now}`,
      query: cleanDomain,
      type: 'DOMAIN',
      lat: geo.lat,
      lon: geo.lon,
      city: geo.city,
      country: geo.country,
      asn: geo.asn,
      org: geo.org,
      dnsRecords,
      rdap: rdapInfo ?? {
        registrar: 'Fallback Registry Stub',
        status: ['active'],
      },
      timestamp: now,
      source: liveSource === 'LIVE' || geo.source === 'LIVE' ? 'LIVE' : 'SIM',
      raw: {
        domain: cleanDomain,
        resolvedIp,
        dnsRecords,
        rdap: rdapInfo,
        geo: geo.raw,
      },
    };
  }

  // Fallback city / keyword match
  const matchedLoc =
    STRATEGIC_LOCATIONS.find((l) =>
      l.name.toLowerCase().includes(query.toLowerCase())
    ) ?? STRATEGIC_LOCATIONS[hashStr(query) % STRATEGIC_LOCATIONS.length];

  return {
    id: `recon-${now}`,
    query,
    type: 'COORDS',
    lat: matchedLoc.lat,
    lon: matchedLoc.lon,
    city: matchedLoc.name,
    country: matchedLoc.country,
    asn: 'GEO-REF',
    org: `Strategic ${matchedLoc.kind}`,
    timestamp: now,
    source: 'SIM',
    raw: { query, matchedLocation: matchedLoc },
  };
}

export function reconResultToEntity(
  res: ReconResult,
  originCoords?: { lat: number; lon: number; label: string }
): TrackedEntity {
  return {
    id: res.id,
    layer: 'recon',
    callsign: res.query.toUpperCase().slice(0, 22),
    subtitle: `${res.city ?? 'Target'} · ${res.asn ?? res.type}`,
    classification: 'INFRA',
    severity: 'INFO',
    status: 'STATIONARY',
    lat: res.lat,
    lon: res.lon,
    altitude: 0,
    heading: 0,
    speed: 0,
    speedUnit: 'km/h',
    arcTarget: originCoords ?? {
      lat: 38.9072,
      lon: -77.0369,
      label: 'Command Relay',
    },
    sparkline: Array.from({ length: 10 }, (_, idx) => ({
      t: `P-${9 - idx}`,
      value: Math.round(18 + Math.sin(idx * 0.9) * 6),
    })),
    timestamp: res.timestamp,
    source: res.source,
    metadata: {
      reconType: res.type,
      asn: res.asn,
      org: res.org,
      city: res.city,
      country: res.country,
      dnsRecords: res.dnsRecords,
      rdap: res.rdap,
      raw: res.raw,
    },
  };
}
