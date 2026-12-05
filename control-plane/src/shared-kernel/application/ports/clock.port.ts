export const CLOCK = Symbol('CLOCK');

// Always real time, for times another system stamps, such as GitHub's delivery log, which a clock moved for testing must not shift.
export const WALL_CLOCK = Symbol('WALL_CLOCK');

export interface ClockPort {
  now(): Date;
  sleep(ms: number, cancelled?: AbortSignal): Promise<void>;
}
