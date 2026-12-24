import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type TooltipSide = 'left' | 'top' | 'top-start' | 'top-end' | 'bottom';

interface ToolTipButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  shortcut?: string;
  side?: TooltipSide;
  children: ReactNode;
}

const POSITION_CLASSES: Record<TooltipSide, string> = {
  left: 'right-full mr-2 top-1/2 -translate-y-1/2',
  top: 'bottom-full mb-1.5 left-1/2 -translate-x-1/2',
  'top-start': 'bottom-full mb-1.5 left-0',
  'top-end': 'bottom-full mb-1.5 right-0',
  bottom: 'top-full mt-1.5 left-1/2 -translate-x-1/2',
};

export function ToolTipButton({
  label,
  shortcut,
  side = 'left',
  className = '',
  children,
  ...rest
}: ToolTipButtonProps) {
  return (
    <button
      type="button"
      aria-label={shortcut ? `${label} (${shortcut})` : label}
      className={`group relative ${className}`}
      {...rest}
    >
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none absolute ${POSITION_CLASSES[side]} z-40 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-75 px-2 py-0.5 rounded-[2px] bg-[#06090D]/95 border border-[#2C3E52] shadow-[0_6px_18px_rgba(0,0,0,0.65)] font-mono-tac text-[9px] tracking-[0.08em] text-[#D8E2EC] whitespace-nowrap flex items-center gap-1.5`}
      >
        <span>{label}</span>
        {shortcut && (
          <span className="text-[#38BDF8] font-semibold">[{shortcut}]</span>
        )}
      </span>
    </button>
  );
}
