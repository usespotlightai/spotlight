/** Far above what linear work takes on a slow machine, far below what the same input takes when its cost grows faster. */
export const LINEAR_WITHIN_MS = 3_000;

/** Processor time, not time on the clock, so a busy machine can hardly make a test fail. */
export const cpuMsOf = (work: () => unknown): number => {
  const before = process.cpuUsage();
  work();

  return process.cpuUsage(before).user / 1000;
};
