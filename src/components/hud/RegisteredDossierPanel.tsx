import { useEffect, useState } from 'react';
import { Anchor, ExternalLink, FileCheck2, Plane, Satellite } from 'lucide-react';
import {
  type AircraftRegistryRecord,
  type SatelliteRegistryRecord,
  decodeMmsiFlagState,
  fetchAircraftRegistry,
  fetchSatelliteRegistry,
} from '../../services/registryService';
import { useOsintStore } from '../../store/useOsintStore';
import type { TrackedEntity } from '../../types/osint';

interface Props {
  entity: TrackedEntity;
}

export function RegisteredDossierPanel({ entity }: Props) {
  const flyTo = useOsintStore((s) => s.flyTo);
  const show3D = useOsintStore((s) => s.show3D);

  const [aircraftReg, setAircraftReg] = useState<AircraftRegistryRecord | null>(null);
  const [satReg, setSatReg] = useState<SatelliteRegistryRecord | null>(null);
  const [loading, setLoading] = useState(false);

  const icao24 =
    entity.layer === 'aviation'
      ? String(entity.metadata.icao24 ?? entity.id.replace(/^ac-/, ''))
      : '';
  const noradId =
    entity.layer === 'satellites'
      ? String(entity.metadata.noradId ?? entity.id.replace(/^sat-/, ''))
      : '';
  const tleLine1 =
    entity.layer === 'satellites' ? (entity.metadata.tleLine1 as string | undefined) : undefined;

  useEffect(() => {
    let active = true;
    setAircraftReg(null);
    setSatReg(null);

    if (entity.layer === 'aviation' && icao24) {
      setLoading(true);
      void fetchAircraftRegistry(icao24, entity.callsign).then((rec) => {
        if (!active) return;
        setAircraftReg(rec);
        setLoading(false);
      });
    } else if (entity.layer === 'satellites' && noradId) {
      setLoading(true);
      void fetchSatelliteRegistry(noradId, tleLine1).then((rec) => {
        if (!active) return;
        setSatReg(rec);
        setLoading(false);
      });
    } else {
      setLoading(false);
    }

    return () => {
      active = false;
    };
  }, [entity.id, entity.layer, entity.callsign, icao24, noradId, tleLine1]);

  if (
    entity.layer !== 'aviation' &&
    entity.layer !== 'satellites' &&
    entity.layer !== 'maritime'
  ) {
    return null;
  }

  if (entity.layer === 'maritime') {
    const mmsi = String(entity.metadata.mmsi ?? '');
    const flagState = decodeMmsiFlagState(mmsi);
    const imo = entity.metadata.imo ? String(entity.metadata.imo) : undefined;
    const callSign = entity.metadata.callSign ? String(entity.metadata.callSign) : undefined;
    const dest = entity.metadata.destination ? String(entity.metadata.destination) : undefined;

    return (
      <div className="border border-[#18212C] rounded-[2px] bg-[#06090D] p-2.5 space-y-1.5 font-mono-tac text-[9px]">
        <div className="flex items-center justify-between border-b border-[#18212C] pb-1">
          <span className="flex items-center gap-1.5 text-[#00D084]">
            <Anchor className="w-3 h-3" />
            <span>REGISTERED VESSEL RECORD</span>
          </span>
          <span className="text-[#64768A]">AIS STATIC</span>
        </div>

        <div className="space-y-1">
          {flagState && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">FLAG STATE (MID)</span>
              <span className="text-[#D8E2EC] text-right">{flagState}</span>
            </div>
          )}
          {mmsi && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">MMSI</span>
              <span className="text-[#D8E2EC]">{mmsi}</span>
            </div>
          )}
          {imo && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">IMO NUMBER</span>
              <span className="text-[#38BDF8]">{imo}</span>
            </div>
          )}
          {callSign && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">RADIO CALLSIGN</span>
              <span className="text-[#D8E2EC]">{callSign}</span>
            </div>
          )}
          {dest && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">AIS DESTINATION</span>
              <span className="text-[#00D084] text-right">{dest}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (entity.layer === 'satellites') {
    const originCountry = String(entity.metadata.originCountry ?? 'NORAD Registry');
    const maker = String(entity.metadata.manufacturer ?? 'Verified Registry');
    const operator = satReg?.operator || String(entity.metadata.operator ?? '');

    return (
      <div className="border border-[#18212C] rounded-[2px] bg-[#06090D] p-2.5 space-y-1.5 font-mono-tac text-[9px]">
        <div className="flex items-center justify-between border-b border-[#18212C] pb-1">
          <span className="flex items-center gap-1.5 text-[#A855F7]">
            <Satellite className="w-3 h-3" />
            <span>REGISTERED SPACECRAFT</span>
          </span>
          <span className="text-[#64768A]">
            {loading ? 'LOOKING UP...' : satReg?.source ?? 'NORAD'}
          </span>
        </div>

        <div className="space-y-1">
          <div className="flex justify-between gap-2">
            <span className="text-[#64768A]">NORAD / COSPAR</span>
            <span className="text-[#D8E2EC] text-right">
              {noradId}
              {satReg?.cosparId ? ` · ${satReg.cosparId}` : ''}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-[#64768A]">ORIGIN / COUNTRY</span>
            <span className="text-[#D8E2EC] text-right">
              {satReg?.countries ? `${originCountry} (${satReg.countries})` : originCountry}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-[#64768A]">MANUFACTURER</span>
            <span className="text-[#38BDF8] text-right">{maker}</span>
          </div>
          {operator && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">OPERATOR</span>
              <span className="text-[#D8E2EC] text-right">{operator}</span>
            </div>
          )}
          {satReg?.launched && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">LAUNCH DATE</span>
              <span className="text-[#00D084]">{satReg.launched}</span>
            </div>
          )}
          {satReg?.status && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">REGISTRY STATUS</span>
              <span className="text-[#00D084] uppercase">{satReg.status}</span>
            </div>
          )}
          {satReg?.altNames && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A] shrink-0">DESIGNATIONS</span>
              <span className="text-[#8FA1B5] text-right truncate max-w-[165px]">
                {satReg.altNames}
              </span>
            </div>
          )}
          {satReg?.website && (
            <div className="pt-0.5 flex justify-end">
              <a
                href={satReg.website}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#38BDF8] hover:underline flex items-center gap-1 text-[8.5px]"
              >
                <span>AGENCY / MISSION RECORD</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Aviation ICAO24 Registry + Flight vs Plane Differentiator
  const regTail = aircraftReg?.registration || (entity.metadata.registration as string | undefined);
  const mfg = aircraftReg?.manufacturer;
  const model = aircraftReg?.aircraftModel || (entity.metadata.description as string | undefined);
  const typeCode = aircraftReg?.icaoTypeCode || (entity.metadata.aircraftType as string | undefined);
  const owner = aircraftReg?.registeredOwners || (entity.metadata.operator as string | undefined);
  const role = (entity.metadata.aircraftRole as string | undefined) ?? 'CIVIL';
  const aviationKind =
    aircraftReg?.routeCode || entity.metadata.flightIata || entity.metadata.flightIcao
      ? 'FLIGHT'
      : ((entity.metadata.aviationKind as string | undefined) ?? 'PLANE');
  const isFlight = role === 'CIVIL' && aviationKind === 'FLIGHT';

  return (
    <div className="border border-[#18212C] rounded-[2px] bg-[#06090D] p-2.5 space-y-1.5 font-mono-tac text-[9px]">
      <div className="flex items-center justify-between border-b border-[#18212C] pb-1">
        <span className="flex items-center gap-1.5 text-[#38BDF8]">
          {loading ? <FileCheck2 className="w-3 h-3 animate-pulse" /> : <Plane className="w-3 h-3" />}
          <span>FLIGHT VS. PLANE DOSSIER</span>
        </span>
        <span className="text-[#64768A]">
          {loading ? 'QUERYING HEXDB...' : aircraftReg?.source ?? 'ADS-B'}
        </span>
      </div>

      {/* Flight vs Plane Operational Differentiator */}
      <div className="grid grid-cols-2 gap-1 pb-1.5 border-b border-[#18212C]/80">
        <div
          className={`p-1.5 rounded-[2px] border ${
            isFlight || role === 'MIL'
              ? 'border-[#00E5FF]/35 bg-[#00E5FF]/[0.06]'
              : 'border-[#18212C] bg-[#090D12]'
          }`}
        >
          <div className="text-[7.5px] text-[#64768A]">FLIGHT (MISSION)</div>
          <div
            className="text-[9.5px] font-semibold truncate"
            style={{ color: isFlight ? '#00E5FF' : role === 'MIL' ? '#FFB020' : '#64768A' }}
          >
            {isFlight
              ? `${entity.callsign}${aircraftReg?.routeCode ? ` · ${aircraftReg.routeCode}` : ''}`
              : role === 'MIL' || role === 'DRONE'
                ? `${entity.callsign} (${role})`
                : 'None (Tail-Reg Only)'}
          </div>
        </div>
        <div
          className={`p-1.5 rounded-[2px] border ${
            !isFlight && role === 'CIVIL'
              ? 'border-[#2DD4BF]/40 bg-[#2DD4BF]/[0.07]'
              : 'border-[#18212C] bg-[#090D12]'
          }`}
        >
          <div className="text-[7.5px] text-[#64768A]">PLANE (AIRFRAME)</div>
          <div className="text-[9.5px] font-semibold text-[#2DD4BF] truncate">
            {regTail || `HEX ${icao24.toUpperCase()}`}
            {typeCode ? ` · ${typeCode}` : ''}
          </div>
        </div>
      </div>

      {!loading && !regTail && !mfg && !model && !owner && !aircraftReg?.routeCode ? (
        <div className="text-[8.5px] text-[#64768A]">
          ICAO24 {icao24.toUpperCase()} · Operating as{' '}
          {isFlight ? 'Commercial Flight' : role === 'CIVIL' ? 'Individual Plane' : role}. No public
          owner record indexed in HexDB/adsb.fi.
        </div>
      ) : (
        <div className="space-y-1">
          {regTail && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">TAIL REGISTRATION</span>
              <span className="text-[#00D084] font-semibold">{regTail}</span>
            </div>
          )}
          {(mfg || model) && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">AIRFRAME</span>
              <span className="text-[#D8E2EC] text-right">
                {[mfg, model, typeCode ? `(${typeCode})` : undefined].filter(Boolean).join(' ')}
              </span>
            </div>
          )}
          {owner && (
            <div className="flex justify-between gap-2">
              <span className="text-[#64768A]">REGISTERED OWNER</span>
              <span className="text-[#FFB020] text-right">{owner}</span>
            </div>
          )}
          {aircraftReg?.routeCode && (
            <div className="pt-1 border-t border-[#18212C]/80 space-y-1">
              <div className="flex justify-between gap-2">
                <span className="text-[#64768A]">FILED ROUTE</span>
                <span className="text-[#38BDF8] font-semibold">{aircraftReg.routeCode}</span>
              </div>
              {aircraftReg.originAirport && (
                <button
                  type="button"
                  onClick={() => {
                    const ap = aircraftReg.originAirport;
                    if (ap?.lat !== undefined && ap?.lon !== undefined) {
                      flyTo(ap.lat, ap.lon, 8.2, show3D ? 42 : 0, 0);
                    }
                  }}
                  className="w-full flex justify-between gap-2 text-left hover:text-[#38BDF8]"
                >
                  <span className="text-[#64768A] shrink-0">DEP {aircraftReg.originAirport.icao}</span>
                  <span className="text-[#8FA1B5] truncate text-right">
                    {aircraftReg.originAirport.airport}
                    {aircraftReg.originAirport.countryCode
                      ? ` (${aircraftReg.originAirport.countryCode})`
                      : ''}
                  </span>
                </button>
              )}
              {aircraftReg.destAirport && (
                <button
                  type="button"
                  onClick={() => {
                    const ap = aircraftReg.destAirport;
                    if (ap?.lat !== undefined && ap?.lon !== undefined) {
                      flyTo(ap.lat, ap.lon, 8.2, show3D ? 42 : 0, 0);
                    }
                  }}
                  className="w-full flex justify-between gap-2 text-left hover:text-[#00D084]"
                >
                  <span className="text-[#64768A] shrink-0">ARR {aircraftReg.destAirport.icao}</span>
                  <span className="text-[#8FA1B5] truncate text-right">
                    {aircraftReg.destAirport.airport}
                    {aircraftReg.destAirport.countryCode
                      ? ` (${aircraftReg.destAirport.countryCode})`
                      : ''}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
