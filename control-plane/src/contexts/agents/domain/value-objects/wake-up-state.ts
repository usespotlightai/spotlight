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

export type WakeUpRefusal = 'paused' | 'at-ceiling';

export type WakeUpCancellation =
  | 'agent-gone'
  | 'conversation-gone'
  | 'question-closed'
  | 'took-too-long';
