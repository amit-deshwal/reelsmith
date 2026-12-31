// How long each stage of a shot plan's build takes (ms), kept in its report: what to speed up is decided from these.
export type Stage = 'analysis' | 'opening' | 'tracking' | 'steadying' | 'faces' | 'layout' | 'slowMotion';
export type StageTimes = Partial<Record<Stage, number>> & { total: number };

export type RunStage = <T>(stage: Stage, work: () => Promise<T>) => Promise<T>;

export function stageClock(now: () => number = () => performance.now()) {
  const start = now(), ms: Partial<Record<Stage, number>> = {};
  return {
    async run<T>(stage: Stage, work: () => Promise<T>): Promise<T> {
      const from = now();
      try { return await work(); } finally { ms[stage] = Math.round((ms[stage] ?? 0) + now() - from); }
    },
    done: (): StageTimes => ({ ...ms, total: Math.round(now() - start) }),
  };
}
