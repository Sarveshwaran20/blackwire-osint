import { useEffect } from 'react';
import { useOsintStore } from '../../store/useOsintStore';
import type { TrackedEntity } from '../../types/osint';
import {
  advanceAviationFleet,
  aviationFeedAdapter,
  onAviationBackgroundMerge,
  resetAviationCache,
  setAviationFocusPoint,
} from './aviationFeed';
import { cameraFeedAdapter } from './cameraFeed';
import {
  advanceMaritimeFleet,
  maritimeFeedAdapter,
  resetMaritimeCache,
} from './maritimeFeed';
import { buildOsintTickerEvents, osintEventsFeedAdapter } from './osintEventsFeed';
import {
  propagateSatellitesAt,
  resetSatelliteCache,
  satelliteFeedAdapter,
} from './satelliteFeed';
import { seismicFeedAdapter } from './seismicFeed';

const INITIAL_RECON_WATCHPOINTS: TrackedEntity[] = [
  {
    id: 'recon-init-1',
    layer: 'recon',
    callsign: 'OP-RELAY-IAD',
    subtitle: 'Ashburn IXP · AS15169',
    classification: 'INFRA',
    severity: 'INFO',
    status: 'STATIONARY',
    lat: 39.0438,
    lon: -77.4874,
    altitude: 0,
    heading: 0,
    speed: 0,
    speedUnit: 'km/h',
    arcTarget: { lat: 50.1109, lon: 8.6821, label: 'DE-CIX Frankfurt' },
    sparkline: Array.from({ length: 10 }, (_, idx) => ({
      t: `-${(9 - idx) * 5}m`,
      value: Math.round(14 + Math.sin(idx * 0.7) * 3),
    })),
    timestamp: Date.now(),
    source: 'SIM',
    metadata: {
      reconType: 'WATCHPOINT',
      asn: 'AS15169',
      city: 'Ashburn, VA',
      country: 'United States',
      role: 'Primary OSINT Relay Watchpoint',
    },
  },
  {
    id: 'recon-init-2',
    layer: 'recon',
    callsign: 'SDSC-SHAR-01',
    subtitle: 'Sriharikota Telemetry · IN',
    classification: 'GOV',
    severity: 'INFO',
    status: 'STATIONARY',
    lat: 13.7199,
    lon: 80.2304,
    altitude: 0,
    heading: 0,
    speed: 0,
    speedUnit: 'km/h',
    arcTarget: { lat: 12.9716, lon: 77.5946, label: 'ISTRAC Bengaluru' },
    sparkline: Array.from({ length: 10 }, (_, idx) => ({
      t: `-${(9 - idx) * 5}m`,
      value: Math.round(22 + Math.cos(idx * 0.6) * 4),
    })),
    timestamp: Date.now(),
    source: 'SIM',
    metadata: {
      reconType: 'WATCHPOINT',
      asn: 'IN-SPACE-NET',
      city: 'Sriharikota',
      country: 'India',
      role: 'Orbital Downlink Watchpoint',
    },
  },
];

let manualRefreshCallback: (() => Promise<void>) | null = null;

export async function triggerLiveFeedReconnect(): Promise<void> {
  resetAviationCache();
  resetSatelliteCache();
  resetMaritimeCache();
  if (manualRefreshCallback) {
    await manualRefreshCallback();
  }
}

export function useFeedEngine() {
  useEffect(() => {
    const store = useOsintStore.getState();

    // Seed non-synthetic / verified structural layers immediately;
    // Aviation, Satellites, and Maritime stay empty until real live APIs respond (zero fake names).
    const initSeis = seismicFeedAdapter.generateFallbackData();
    const initCyber = osintEventsFeedAdapter.generateFallbackData();
    const initCams = cameraFeedAdapter.generateFallbackData();

    store.setLayerEntities('seismic', initSeis);
    store.setLayerEntities('cyber', initCyber);
    store.setLayerEntities('cameras', initCams);
    if (store.entitiesByLayer.recon.length === 0) {
      store.setLayerEntities('recon', INITIAL_RECON_WATCHPOINTS);
    }
    store.setEvents(buildOsintTickerEvents(initCyber, initSeis));
    store.pushSnapshot();

    let cancelled = false;

    onAviationBackgroundMerge((avRes) => {
      if (cancelled) return;
      const st = useOsintStore.getState();
      if (st.playbackIndex !== null) return;
      st.setLayerEntities('aviation', avRes.items);
      st.setEvents(
        buildOsintTickerEvents(
          st.entitiesByLayer.cyber,
          st.entitiesByLayer.seismic,
          avRes.items
        )
      );
      st.updateFeedHealth('aviation', {
        status: avRes.source,
        latencyMs: avRes.latencyMs,
        lastUpdated: Date.now(),
        entityCount: avRes.items.length,
        message: avRes.message,
      });
    });

    async function refreshLiveFeeds() {
      const s = useOsintStore.getState();
      if (s.playbackIndex !== null) return;

      setAviationFocusPoint(s.viewport.lat, s.viewport.lon);

      const [seisRes, satRes, avRes, marRes, osintRes, camRes] = await Promise.all([
        seismicFeedAdapter.fetchLive(),
        satelliteFeedAdapter.fetchLive(),
        aviationFeedAdapter.fetchLive(),
        maritimeFeedAdapter.fetchLive(),
        osintEventsFeedAdapter.fetchLive(),
        cameraFeedAdapter.fetchLive(),
      ]);

      if (cancelled) return;

      const current = useOsintStore.getState();
      const eventsNeedUpdate =
        current.entitiesByLayer.cyber !== osintRes.items ||
        current.entitiesByLayer.seismic !== seisRes.items ||
        current.entitiesByLayer.aviation !== avRes.items;
      if (current.entitiesByLayer.seismic !== seisRes.items) {
        current.setLayerEntities('seismic', seisRes.items);
      }
      if (current.entitiesByLayer.satellites !== satRes.items) {
        current.setLayerEntities('satellites', satRes.items);
      }
      if (current.entitiesByLayer.aviation !== avRes.items) {
        current.setLayerEntities('aviation', avRes.items);
      }
      if (current.entitiesByLayer.maritime !== marRes.items) {
        current.setLayerEntities('maritime', marRes.items);
      }
      if (current.entitiesByLayer.cyber !== osintRes.items) {
        current.setLayerEntities('cyber', osintRes.items);
      }
      if (current.entitiesByLayer.cameras !== camRes.items) {
        current.setLayerEntities('cameras', camRes.items);
      }
      if (eventsNeedUpdate) {
        current.setEvents(
          buildOsintTickerEvents(osintRes.items, seisRes.items, avRes.items)
        );
      }

      const now = Date.now();
      current.updateFeedHealth('seismic', {
        status: seisRes.source,
        latencyMs: seisRes.latencyMs,
        lastUpdated: now,
        entityCount: seisRes.items.length,
        message: seisRes.message,
      });
      current.updateFeedHealth('satellites', {
        status: satRes.source,
        latencyMs: satRes.latencyMs,
        lastUpdated: now,
        entityCount: satRes.items.length,
        message: satRes.message,
      });
      current.updateFeedHealth('aviation', {
        status: avRes.source,
        latencyMs: avRes.latencyMs,
        lastUpdated: now,
        entityCount: avRes.items.length,
        message: avRes.message,
      });
      current.updateFeedHealth('maritime', {
        status: marRes.source,
        latencyMs: marRes.latencyMs,
        lastUpdated: now,
        entityCount: marRes.items.length,
        message: marRes.message,
      });
      current.updateFeedHealth('osint', {
        status: osintRes.source,
        latencyMs: osintRes.latencyMs,
        lastUpdated: now,
        entityCount: osintRes.items.length,
        message: osintRes.message,
      });
      current.updateFeedHealth('cameras', {
        status: camRes.source,
        latencyMs: camRes.latencyMs,
        lastUpdated: now,
        entityCount: camRes.items.length,
        message: camRes.message,
      });
    }

    manualRefreshCallback = refreshLiveFeeds;
    void refreshLiveFeeds();

    // Smooth kinematic tick every 4.0s (SGP4 on live NORAD TLEs + bounded short extrapolation)
    let tickCount = 0;
    const motionTimer = window.setInterval(() => {
      if (document.hidden) return;
      const s = useOsintStore.getState();
      if (s.playbackIndex !== null) return;

      tickCount++;
      // Only propagate kinematic layers that are actively visible; pace global-zoom air/sea updates
      if (s.layers.satellites) {
        const nextSat = propagateSatellitesAt(new Date());
        if (nextSat.length > 0 || s.entitiesByLayer.satellites.length > 0) {
          s.setLayerEntities('satellites', nextSat);
        }
      }
      const runAirTick = s.viewport.zoom >= 4.2 || tickCount % 2 === 0;
      if (s.layers.aviation && runAirTick && s.entitiesByLayer.aviation.length > 0) {
        const dtAir = s.viewport.zoom >= 4.2 ? 4.0 : 8.0;
        s.setLayerEntities('aviation', advanceAviationFleet(s.entitiesByLayer.aviation, dtAir));
      }
      if (s.layers.maritime && tickCount % 4 === 0 && s.entitiesByLayer.maritime.length > 0) {
        s.setLayerEntities('maritime', advanceMaritimeFleet(s.entitiesByLayer.maritime, 16.0));
      }

      if (tickCount % 3 === 0) {
        s.pushSnapshot();
      }
    }, 4000);

    // Periodic live endpoint refresh every 45s
    const liveRefreshTimer = window.setInterval(() => {
      void refreshLiveFeeds();
    }, 45_000);

    return () => {
      cancelled = true;
      manualRefreshCallback = null;
      onAviationBackgroundMerge(null);
      window.clearInterval(motionTimer);
      window.clearInterval(liveRefreshTimer);
    };
  }, []);
}
