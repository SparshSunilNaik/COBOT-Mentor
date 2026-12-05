import { motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { IntelligenceCore, type CoreState } from './core/IntelligenceCore';

/** The one orchestrated moment per page: the core boots, then the headline and readouts settle in. */
export function Hero({
  heading,
  lead,
  readouts,
  coreState = 'idle',
}: {
  heading: ReactNode;
  lead?: ReactNode;
  readouts?: ReactNode;
  coreState?: CoreState;
}) {
  const reduce = useReducedMotion();
  const rise = (delay: number) =>
    reduce ? {} : { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { delay, duration: 0.6, ease: [0.2, 0.7, 0.1, 1] as const } };

  return (
    <section className="relative mb-10 grid items-center gap-6 md:grid-cols-[minmax(240px,360px)_1fr] md:gap-12">
      <motion.div
        className="mx-auto md:mx-0"
        {...(reduce ? {} : { initial: { opacity: 0, scale: 0.9 }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.9, ease: [0.2, 0.7, 0.1, 1] } })}
      >
        <IntelligenceCore state={coreState} size={300} className="max-w-full" />
      </motion.div>
      <div className="min-w-0">
        <motion.h1 className="type-display text-4xl text-ion md:text-[3.25rem]" {...rise(0.25)}>
          {heading}
        </motion.h1>
        {lead && (
          <motion.p className="mt-4 max-w-[62ch] text-slate" {...rise(0.4)}>
            {lead}
          </motion.p>
        )}
        {readouts && (
          <motion.div className="mt-8 grid grid-cols-2 gap-x-8 gap-y-6 border-t border-line pt-6 sm:grid-cols-4" {...rise(0.55)}>
            {readouts}
          </motion.div>
        )}
      </div>
    </section>
  );
}
