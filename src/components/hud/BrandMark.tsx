interface BrandMarkProps {
  className?: string;
}

/**
 * Custom geometric SIGINT aperture insignia for BLACKWIRE.
 */
export function BrandMark({ className = 'w-5 h-5' }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Outer octagonal aperture */}
      <polygon
        points="12,1.75 20.25,6.5 20.25,17.5 12,22.25 3.75,17.5 3.75,6.5"
        stroke="#2C3E52"
        strokeWidth="1.35"
      />
      {/* Precision crosshair ticks */}
      <line x1="12" y1="3.5" x2="12" y2="6.5" stroke="#D8E2EC" strokeWidth="1.2" />
      <line x1="12" y1="17.5" x2="12" y2="20.5" stroke="#D8E2EC" strokeWidth="1.2" />
      <line x1="4.8" y1="12" x2="7.5" y2="12" stroke="#D8E2EC" strokeWidth="1.2" />
      <line x1="16.5" y1="12" x2="19.2" y2="12" stroke="#D8E2EC" strokeWidth="1.2" />
      {/* Inner tracking ring & active phosphor core */}
      <circle cx="12" cy="12" r="4.2" stroke="#00D084" strokeWidth="1.25" />
      <circle cx="12" cy="12" r="1.4" fill="#00D084" />
    </svg>
  );
}
