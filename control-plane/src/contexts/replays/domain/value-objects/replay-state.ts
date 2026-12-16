export const REPLAY_STATES = [
  'queued',
  'running',
  'finished',
  'stopped',
  'ceiling-reached',
  // A station calibration that reached its ceiling unfinished: it holds no runners and resumes once its budget allows.
  'paused',
] as const;

export type ReplayState = (typeof REPLAY_STATES)[number];

const REPLAY_END_STATES = [
  'finished',
  'stopped',
  'ceiling-reached',
  'deleted',
] as const;

export type ReplayEndState = (typeof REPLAY_END_STATES)[number];

export const isReplayEndState = (state: string): state is ReplayEndState =>
  REPLAY_END_STATES.some((each) => each === state);
