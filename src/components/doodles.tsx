import type { SVGProps } from "react";

type DoodleProps = SVGProps<SVGSVGElement>;

export function Scribble({ className, ...props }: DoodleProps) {
  return (
    <svg viewBox="0 0 300 18" fill="none" preserveAspectRatio="none" aria-hidden="true" className={className} {...props}>
      <path
        d="M4 11.5c28-6 44 4 73-2 25-5 41 2 68-1.5 24-3 48 4 72-1 16-3 38 3 79-4"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <path
        d="M10 15c36-3 50 2 88-1 40-3 59 1 90-1 30-2 55 2 106-3"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.75"
      />
    </svg>
  );
}

export function DoodleArrow({ className, ...props }: DoodleProps) {
  return (
    <svg viewBox="0 0 120 100" fill="none" aria-hidden="true" className={className} {...props}>
      <path d="M14 12c6 34 28 55 73 63" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M67 59l23 17-18 20" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Star({ className, ...props }: DoodleProps) {
  return (
    <svg viewBox="0 0 60 60" fill="none" aria-hidden="true" className={className} {...props}>
      <path
        d="M30 5l7.5 17.5L57 24 41 38l5 19-16-10.5L14 57l6-19L4 24l19-1.5z"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      <path
        d="M30 11l5.5 13 15 1-12 10 3.5 14L30 41l-12 8 3.5-14-12-10 15-1z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        opacity="0.55"
      />
    </svg>
  );
}

export function Sparkle({ className, ...props }: DoodleProps) {
  return (
    <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" className={className} {...props}>
      <path
        d="M20 3c1.5 8 4 12 15 15-11 2.5-13.5 5-15 16-1.5-11-4-13.5-15-16 11-3 13.5-7 15-15z"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path d="M31 29l4 5M7 30l3 4" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function Squiggle({ className, ...props }: DoodleProps) {
  return (
    <svg viewBox="0 0 400 12" fill="none" preserveAspectRatio="none" aria-hidden="true" className={className} {...props}>
      <path
        d="M3 7c18-6 32 6 52 0s34 5 54 0 34 5 54 0 34 5 54 0 34 5 54 0 34 5 54 0 34 4 64-1"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function LoopIcon({ className, ...props }: DoodleProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...props}>
      <path d="M20 11a8 8 0 1 0-2.4 6.4" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M20 5v6h-6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MicIcon({ className, ...props }: DoodleProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...props}>
      <path
        d="M12 3.5c-2 0-3.3 1.6-3.3 3.6v4.6c0 2 1.3 3.5 3.3 3.5s3.3-1.5 3.3-3.5V7.1c0-2-1.3-3.6-3.3-3.6z"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path d="M5.5 11.2c.2 4 2.8 6.6 6.5 6.6s6.3-2.6 6.5-6.6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M12 17.8v3.4M8.5 21.5h7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function BoomIcon({ className, ...props }: DoodleProps) {
  return (
    <svg viewBox="0 0 60 60" fill="none" aria-hidden="true" className={className} {...props}>
      <path d="M30 4l4 15 13-8-7 14 16 2-15 7 9 13-15-6-3 15-5-15-14 8 6-15-16-3 16-5-8-14 14 8z" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
    </svg>
  );
}
