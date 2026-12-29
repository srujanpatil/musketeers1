interface VoltCrestProps {
  className?: string;
  animated?: boolean;
}

/**
 * Minimal architectural VoltRoute emblem inspired by precision EV badging.
 */
export function VoltCrest({ className = 'w-6 h-6', animated = false }: VoltCrestProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M12 16L32 52L52 16"
        stroke="#F5F7FA"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={animated ? 'volt-crest-stroke' : undefined}
      />
      <path
        d="M22 18L32 36L42 18"
        stroke="#10F5A0"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={animated ? 'volt-crest-stroke' : undefined}
      />
      <path
        d="M20 12H44"
        stroke="#F5F7FA"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeOpacity="0.65"
        className={animated ? 'volt-crest-stroke' : undefined}
      />
    </svg>
  );
}
