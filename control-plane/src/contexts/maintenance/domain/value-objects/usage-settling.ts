export const USAGE_WAITING_FOR = [
  'runs-on-new-config',
  'runs',
  'another-task',
  'time',
] as const;

export type UsageWaitingFor = (typeof USAGE_WAITING_FOR)[number];

export interface UsageSettlingProgress {
  readonly runs: number;
  readonly waitingFor: UsageWaitingFor;
}
