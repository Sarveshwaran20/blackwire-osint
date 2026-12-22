import type { FeedHealth, FeedKey, LayerId, OsintEvent, ReconResult, TrackedEntity } from '../types/osint';
import type { WatchlistItem } from '../store/useOsintStore';
import { formatZuluTime } from './coordinates';

export function computeBearingDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

export function compassOctant(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8] ?? 'N';
}

export function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportMissionSitrep(params: {
  entitiesByLayer: Record<LayerId, TrackedEntity[]>;
  layers: Record<LayerId, boolean>;
  feedHealth: Record<FeedKey, FeedHealth>;
  events: OsintEvent[];
  reconHistory: ReconResult[];
  watchlist: WatchlistItem[];
}) {
  const now = new Date();
  const zulu = formatZuluTime(now);
  const isoStamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);

  const layerLines = (Object.keys(params.entitiesByLayer) as LayerId[]).map((lid) => {
    const cnt = params.entitiesByLayer[lid]?.length ?? 0;
    const state = params.layers[lid] ? 'ACTIVE' : 'MASKED';
    return `- **${lid.toUpperCase()}**: ${cnt} entities (${state})`;
  });

  const feedLines = (Object.values(params.feedHealth) as FeedHealth[]).map(
    (f) => `- **${f.label}**: ${f.status} · ${f.latencyMs}ms · ${f.entityCount} items`
  );

  const priorityEvents = params.events
    .filter((e) => e.severity === 'CRIT' || e.severity === 'ELEV')
    .slice(0, 15)
    .map(
      (e) =>
        `- [${e.severity}] **${e.title}** (${e.lat.toFixed(2)}°, ${e.lon.toFixed(2)}°) — ${e.summary}`
    );

  const watchLines = params.watchlist.map(
    (w) =>
      `- **${w.callsign}** (${w.layer.toUpperCase()}) @ ${w.lat.toFixed(4)}°, ${w.lon.toFixed(4)}° — ${w.subtitle}`
  );

  const reconLines = params.reconHistory.map(
    (r) =>
      `- **${r.query}** [${r.type}/${r.source}] — ${r.city ?? 'Unknown'}, ${r.country ?? 'Unknown'} (${r.asn ?? 'N/A'})`
  );

  const md = [
    `# BLACKWIRE OSINT SITREP`,
    `Generated: ${now.toISOString()} (${zulu})`,
    ``,
    `## 1. Tracked Layers`,
    ...layerLines,
    ``,
    `## 2. Feed Telemetry`,
    ...feedLines,
    ``,
    `## 3. Priority Alerts (CRIT / ELEV)`,
    ...(priorityEvents.length > 0 ? priorityEvents : ['- No elevated alerts recorded.']),
    ``,
    `## 4. Operator Watchlist (${params.watchlist.length})`,
    ...(watchLines.length > 0 ? watchLines : ['- No targets starred in watchlist.']),
    ``,
    `## 5. Recon Lookups (${params.reconHistory.length})`,
    ...(reconLines.length > 0 ? reconLines : ['- No recon queries executed in session.']),
    ``,
  ].join('\n');

  downloadTextFile(`BLACKWIRE-SITREP-${isoStamp}Z.md`, md, 'text/markdown;charset=utf-8');
}
