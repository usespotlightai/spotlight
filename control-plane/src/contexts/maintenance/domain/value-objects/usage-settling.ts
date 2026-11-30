export const RUNS_WAITING_FOR = [
  'runs-on-new-config',
  'runs',
  'another-task',
  'time',
] as const;

export type RunsWaitingFor = (typeof RUNS_WAITING_FOR)[number];

export const USAGE_WAITING_FOR = [...RUNS_WAITING_FOR, 'window-end'] as const;

type UsageWaitingFor = (typeof USAGE_WAITING_FOR)[number];

export interface UsageSettlingProgress {
  readonly runs: number;
  readonly tasks: number | null;
  readonly waitingFor: UsageWaitingFor;
}
