import { lazy, Suspense, useEffect, useState } from 'react';

export type CoreState = 'idle' | 'processing' | 'responding' | 'error';

const CoreScene = lazy(() => import('./CoreScene'));

const STATE_TEXT: Record<CoreState, string> = {
  idle: 'COBOT is ready',
  processing: 'COBOT is thinking',
  responding: 'COBOT is responding',
  error: 'COBOT hit a problem',
};

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/**
 * The COBOT intelligence core. Uses a WebGL scene when available and motion is allowed; otherwise a lightweight
 * SVG core that shows the same states through colour.
 */
export function IntelligenceCore({ state = 'idle', size = 320, className = '' }: { state?: CoreState; size?: number; className?: string }) {
  const reduced = usePrefersReducedMotion();
  const [webgl] = useState(hasWebGL);
  const use3d = webgl && !reduced;

  return (
    <div
      className={`relative ${className}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={STATE_TEXT[state]}
      data-core-state={state}
      data-core-mode={use3d ? 'webgl' : 'fallback'}
    >
      <div className="scan-grid absolute inset-0 rounded-full" />
      {use3d ? (
        <Suspense fallback={<FallbackCore state={state} animate={false} />}>
          <CoreScene state={state} />
        </Suspense>
      ) : (
        <FallbackCore state={state} animate={!reduced} />
      )}
    </div>
  );
}

const FALLBACK_COLOR: Record<CoreState, string> = {
  idle: '#F2B544',
  processing: '#E07B24',
  responding: '#FFD27A',
  error: '#FF6159',
};

function FallbackCore({ state, animate }: { state: CoreState; animate: boolean }) {
  const c = FALLBACK_COLOR[state];
  const spin = (s: number) => (animate ? { animation: `core-spin ${s}s linear infinite`, transformOrigin: '50% 50%' } : undefined);
  return (
    <svg viewBox="0 0 200 200" className="absolute inset-0 h-full w-full" aria-hidden>
      <defs>
        <radialGradient id="core-glow">
          <stop offset="0%" stopColor={c} stopOpacity="0.9" />
          <stop offset="60%" stopColor={c} stopOpacity="0.15" />
          <stop offset="100%" stopColor={c} stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="100" cy="100" r="46" fill="url(#core-glow)" style={animate ? { animation: 'core-breathe 4s ease-in-out infinite', transformOrigin: '50% 50%' } : undefined} />
      <circle cx="100" cy="100" r="14" fill={c} />
      <g style={spin(state === 'processing' ? 4 : 18)}>
        <ellipse cx="100" cy="100" rx="78" ry="26" fill="none" stroke={c} strokeOpacity="0.55" transform="rotate(-24 100 100)" />
      </g>
      <g style={spin(state === 'processing' ? 6 : 26)}>
        <ellipse cx="100" cy="100" rx="66" ry="20" fill="none" stroke="#5ED6E8" strokeOpacity="0.45" transform="rotate(38 100 100)" />
      </g>
      <polygon points="100,52 142,76 142,124 100,148 58,124 58,76" fill="none" stroke={c} strokeOpacity="0.4" />
    </svg>
  );
}
