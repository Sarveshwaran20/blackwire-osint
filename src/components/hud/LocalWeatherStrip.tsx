import { useEffect, useState } from 'react';
import { CloudSun, Wind } from 'lucide-react';
import { fetchLocalWeather, type LocalWeatherTelemetry } from '../../services/weatherService';

interface Props {
  lat: number;
  lon: number;
}

export function LocalWeatherStrip({ lat, lon }: Props) {
  const [wx, setWx] = useState<LocalWeatherTelemetry | null>(null);

  const qLat = Math.round(lat * 5) / 5;
  const qLon = Math.round(lon * 5) / 5;

  useEffect(() => {
    let active = true;
    void fetchLocalWeather(qLat, qLon).then((res) => {
      if (active) setWx(res);
    });
    return () => {
      active = false;
    };
  }, [qLat, qLon]);

  if (!wx) return null;

  return (
    <div className="border border-[#18212C] rounded-[2px] bg-[#06090D] px-2.5 py-1.5 font-mono-tac text-[9px] space-y-1">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[#64768A]">
          <CloudSun className="w-3 h-3 text-[#38BDF8]" />
          <span>LOCAL WX (OPEN-METEO)</span>
        </span>
        <span className="text-[#D8E2EC] tabular-nums">
          {wx.temperatureC}°C · {wx.pressureHpa} hPa
        </span>
      </div>
      <div className="flex items-center justify-between text-[8.5px] text-[#8FA1B5] tabular-nums">
        <span className="flex items-center gap-1">
          <Wind className="w-2.5 h-2.5 text-[#00D084]" />
          <span>
            {wx.windSpeedKmh} km/h @ {wx.windDirDeg}°
          </span>
        </span>
        <span>
          CLD {wx.cloudCoverPct}% · VIS {wx.visibilityKm} km
        </span>
      </div>
    </div>
  );
}
