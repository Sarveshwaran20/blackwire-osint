import { useEffect, useState } from 'react';
import { useOsintStore } from '../../store/useOsintStore';
import { BrandMark } from './BrandMark';

const BOOT_LINES = [
  'BW-09 KERNEL · WGS84 GEOSPATIAL BUS',
  'MOUNTING SGP4 + ADS-B + HLS OPTICAL GRID',
  'CONSOLE READY',
];

export function BootOverlay() {
  const bootComplete = useOsintStore((s) => s.bootComplete);
  const setBootComplete = useOsintStore((s) => s.setBootComplete);
  const [progress, setProgress] = useState(28);

  useEffect(() => {
    if (bootComplete) return;
    const t1 = window.setTimeout(() => setProgress(72), 200);
    const t2 = window.setTimeout(() => setProgress(100), 500);
    const t3 = window.setTimeout(() => setBootComplete(true), 820);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [bootComplete, setBootComplete]);

  if (bootComplete) return null;

  return (
    <div
      onClick={() => setBootComplete(true)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06090D]/95 backdrop-blur-sm cursor-pointer"
    >
      <div className="relative hud-panel w-full max-w-sm mx-4 p-5 rounded-[2px]">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#18212C]">
          <div className="flex items-center gap-2.5">
            <BrandMark className="w-5 h-5" />
            <div>
              <div className="font-display text-xs font-bold tracking-[0.26em] text-[#D8E2EC]">
                BLACKWIRE
              </div>
              <div className="font-mono-tac text-[9px] tracking-[0.14em] text-[#64768A]">
                SIGINT · GEOINT CONSOLE
              </div>
            </div>
          </div>
          <span className="font-mono-tac text-[9px] text-[#00D084] tracking-wider">
            BW-09
          </span>
        </div>

        <div className="space-y-1.5 mb-4">
          {BOOT_LINES.map((line, i) => (
            <div
              key={line}
              className="font-mono-tac text-[10px] flex items-center gap-2 text-[#8FA1B5]"
            >
              <span
                className={`w-1.5 h-1.5 rounded-[1px] ${
                  progress >= (i + 1) * 32 ? 'bg-[#00D084]' : 'bg-[#2C3E52]'
                }`}
              />
              <span>{line}</span>
            </div>
          ))}
        </div>

        <div className="w-full h-[2px] bg-[#18212C] overflow-hidden mb-2.5">
          <div
            className="h-full bg-[#00D084] transition-all duration-200 ease-out"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-[9px] font-mono-tac text-[#64768A]">
          <span>OSINT OPEN TELEMETRY</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setBootComplete(true);
            }}
            className="text-[#D8E2EC] hover:text-[#00D084]"
          >
            [SKIP]
          </button>
        </div>
      </div>
    </div>
  );
}
