export const WAKE_UP_STATES = [
  'waiting',
  'admitted',
  'started',
  'ended',
  'refused',
  'cancelled',
  'lapsed',
] as const;

export type WakeUpState = (typeof WAKE_UP_STATES)[number];

export const WAKE_UP_RESULTS = ['quiet', 'spoke', 'failed'] as const;

export type WakeUpResult = (typeof WAKE_UP_RESULTS)[number];

export const WAKE_UP_REFUSALS = ['paused', 'at-ceiling'] as const;

export type WakeUpRefusal = (typeof WAKE_UP_REFUSALS)[number];
