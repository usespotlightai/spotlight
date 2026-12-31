export const REQUESTED_CHANGES = [
  'stop',
  'hold',
  'resume',
  'move',
  'close',
] as const;

// What a person can tell an agent to do with a task.
export type RequestedChange = (typeof REQUESTED_CHANGES)[number];

// The work waits, and a person can let it go on.
const PAUSING: readonly RequestedChange[] = ['stop', 'hold'];

export const onlyPauses = (change: RequestedChange): boolean =>
  PAUSING.includes(change);
