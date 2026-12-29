import { useEffect, useRef, useState } from 'react';
import { VoltCrest } from './VoltCrest';

interface StartupSplashProps {
  onComplete: () => void;
}

/**
 * Minimal, luxury-automotive OLED startup reveal for VoltRoute.
 * Precision studio light bloom, dual concentric dial trace, masked typographic
 * reveal with subtle metallic sheen sweep, and whisper-quiet dissolve.
 */
export function StartupSplash({ onComplete }: StartupSplashProps) {
  const [exiting, setExiting] = useState(false);
  const doneRef = useRef(false);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      onComplete();
      return;
    }

    const exitTimer = window.setTimeout(() => {
      if (!doneRef.current) setExiting(true);
    }, 1820);

    const doneTimer = window.setTimeout(() => {
      doneRef.current = true;
      onComplete();
    }, 2380);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        if (doneRef.current) return;
        doneRef.current = true;
        setExiting(true);
        window.setTimeout(onComplete, 360);
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
      window.removeEventListener('keydown', handleKey);
    };
  }, [onComplete]);

  const handleSkip = () => {
    if (exiting || doneRef.current) return;
    doneRef.current = true;
    setExiting(true);
    window.setTimeout(onComplete, 360);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Skip startup animation"
      onClick={handleSkip}
      className={`fixed inset-0 z-[2000] flex flex-col items-center justify-center bg-[#040507] select-none overflow-hidden cursor-pointer ${
        exiting ? 'vr-lux-exit pointer-events-none' : ''
      }`}
    >
      {/* Subtle overhead automotive studio keylight bloom */}
      <div
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[78vw] max-w-[780px] h-[360px] rounded-full vr-lux-bloom"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(226,236,248,0.10) 0%, rgba(16,245,160,0.04) 42%, transparent 72%)',
        }}
      />

      {/* Precision hairline corner registration brackets */}
      <div className="pointer-events-none absolute inset-6 sm:inset-10 vr-lux-fade-soft">
        <div className="absolute top-0 left-0 w-5 h-5 border-t border-l border-white/[0.14]" />
        <div className="absolute top-0 right-0 w-5 h-5 border-t border-r border-white/[0.14]" />
        <div className="absolute bottom-0 left-0 w-5 h-5 border-b border-l border-white/[0.14]" />
        <div className="absolute bottom-0 right-0 w-5 h-5 border-b border-r border-white/[0.14]" />
      </div>

      {/* Center Precision Dial + Crest + Editorial Wordmark */}
      <div className="relative z-10 flex flex-col items-center px-6 text-center">
        {/* Dual concentric precision aperture ring */}
        <div className="relative flex items-center justify-center w-28 h-28 sm:w-32 sm:h-32 mb-6">
          <svg
            viewBox="0 0 120 120"
            className="absolute inset-0 w-full h-full"
            aria-hidden="true"
          >
            <circle
              cx="60"
              cy="60"
              r="54"
              fill="none"
              stroke="rgba(255,255,255,0.07)"
              strokeWidth="1"
            />
            <circle
              cx="60"
              cy="60"
              r="54"
              fill="none"
              stroke="rgba(245,247,250,0.82)"
              strokeWidth="1.25"
              strokeLinecap="round"
              transform="rotate(-90 60 60)"
              className="vr-lux-ring-outer"
            />
            <circle
              cx="60"
              cy="60"
              r="45"
              fill="none"
              stroke="rgba(16,245,160,0.72)"
              strokeWidth="1"
              strokeLinecap="round"
              transform="rotate(90 60 60)"
              className="vr-lux-ring-inner"
            />
          </svg>

          <div className="vr-lux-crest">
            <VoltCrest className="w-10 h-10 sm:w-11 sm:h-11" animated />
          </div>
        </div>

        {/* Clean wide-tracked luxury wordmark with metallic sheen pass */}
        <div className="overflow-hidden">
          <h1 className="font-display text-2xl sm:text-[32px] font-light uppercase tracking-[0.34em] text-[#F5F7FA] pl-[0.34em] vr-lux-wordmark">
            VoltRoute
          </h1>
        </div>

        {/* Expanding precision hairline rule */}
        <div className="mt-4 w-36 sm:w-44 h-[1px] bg-white/[0.1] overflow-hidden">
          <div
            className="h-full w-full vr-lux-rule"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, rgba(16,245,160,0.9) 50%, transparent 100%)',
            }}
          />
        </div>

        {/* Quiet technical subtitle */}
        <p className="mt-3.5 text-[10px] sm:text-[11px] font-mono uppercase tracking-[0.28em] text-[#6E7889] pl-[0.28em] vr-lux-sub">
          EV Route Intelligence
        </p>
      </div>
    </div>
  );
}
