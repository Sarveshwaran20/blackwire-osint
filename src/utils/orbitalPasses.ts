import * as satellite from 'satellite.js';
import type { TrackedEntity } from '../types/osint';
import { compassOctant } from './sitrepExport';

export interface PredictedSatellitePass {
  satId: string;
  callsign: string;
  originCode: string;
  manufacturer: string;
  aosMs: number;
  losMs: number;
  durationMin: number;
  maxElevationDeg: number;
  peakAzimuthDeg: number;
  peakAzimuthOctant: string;
  minRangeKm: number;
  currentlyOverhead: boolean;
}

const satrecPassCache = new Map<string, satellite.SatRec>();

/**
 * Predict upcoming topocentric overhead passes over [observerLat, observerLon]
 * using real SGP4 propagation and ECI->ECF look angles from satellite.js.
 */
export function predictSatellitePasses(
  satellites: TrackedEntity[],
  observerLat: number,
  observerLon: number,
  minElevationDeg = 12,
  horizonMinutes = 120
): PredictedSatellitePass[] {
  if (satellites.length === 0) return [];
  if (!Number.isFinite(observerLat) || !Number.isFinite(observerLon)) return [];

  const observerGd = {
    longitude: satellite.degreesToRadians(observerLon),
    latitude: satellite.degreesToRadians(observerLat),
    height: 0.05,
  };

  const nowMs = Date.now();
  const stepMs = 120_000; // 2-minute propagation step
  const steps = Math.max(10, Math.floor((horizonMinutes * 60_000) / stepMs));
  const results: PredictedSatellitePass[] = [];

  for (let i = 0; i < satellites.length; i++) {
    const sat = satellites[i];
    const line1 = sat.metadata.tleLine1 as string | undefined;
    const line2 = sat.metadata.tleLine2 as string | undefined;
    if (!line1 || !line2) continue;

    // Skip GEO/high MEO stationary links with low motion; focus on crossing LEO/MEO passes
    if (sat.altitude > 24_000_000) continue;

    try {
      const key = `${line1}|${line2}`;
      let satrec = satrecPassCache.get(key);
      if (!satrec) {
        satrec = satellite.twoline2satrec(line1, line2);
        satrecPassCache.set(key, satrec);
      }

      let inPass = false;
      let aosMs = 0;
      let maxEl = -90;
      let peakAz = 0;
      let minRange = Infinity;

      for (let s = 0; s <= steps; s++) {
        const tMs = nowMs + s * stepMs;
        const tDate = new Date(tMs);
        const pv = satellite.propagate(satrec, tDate);
        if (!pv || typeof pv.position === 'boolean' || !pv.position) continue;

        const gmst = satellite.gstime(tDate);
        const ecf = satellite.eciToEcf(pv.position, gmst);
        const look = satellite.ecfToLookAngles(observerGd, ecf);
        const elDeg = satellite.radiansToDegrees(look.elevation);
        const azDeg = ((satellite.radiansToDegrees(look.azimuth) % 360) + 360) % 360;

        if (elDeg >= minElevationDeg) {
          if (!inPass) {
            inPass = true;
            aosMs = tMs;
            maxEl = elDeg;
            peakAz = azDeg;
            minRange = look.rangeSat;
          } else if (elDeg > maxEl) {
            maxEl = elDeg;
            peakAz = azDeg;
            if (look.rangeSat < minRange) minRange = look.rangeSat;
          }
        } else if (inPass) {
          const losMs = tMs;
          results.push({
            satId: sat.id,
            callsign: sat.callsign,
            originCode: String(sat.metadata.originCode ?? 'OTHER'),
            manufacturer: String(sat.metadata.manufacturer ?? 'NORAD'),
            aosMs,
            losMs,
            durationMin: Math.max(2, Math.round((losMs - aosMs) / 60_000)),
            maxElevationDeg: Math.round(maxEl),
            peakAzimuthDeg: Math.round(peakAz),
            peakAzimuthOctant: compassOctant(peakAz),
            minRangeKm: Math.round(minRange),
            currentlyOverhead: aosMs <= nowMs + 60_000,
          });
          inPass = false;
          if (results.length >= 40) break;
        }
      }

      if (inPass) {
        const losMs = nowMs + steps * stepMs;
        results.push({
          satId: sat.id,
          callsign: sat.callsign,
          originCode: String(sat.metadata.originCode ?? 'OTHER'),
          manufacturer: String(sat.metadata.manufacturer ?? 'NORAD'),
          aosMs,
          losMs,
          durationMin: Math.max(2, Math.round((losMs - aosMs) / 60_000)),
          maxElevationDeg: Math.round(maxEl),
          peakAzimuthDeg: Math.round(peakAz),
          peakAzimuthOctant: compassOctant(peakAz),
          minRangeKm: Math.round(minRange),
          currentlyOverhead: aosMs <= nowMs + 60_000,
        });
      }
    } catch {
      // Skip malformed orbital record
    }
  }

  results.sort((a, b) => a.aosMs - b.aosMs || b.maxElevationDeg - a.maxElevationDeg);
  return results.slice(0, 12);
}
