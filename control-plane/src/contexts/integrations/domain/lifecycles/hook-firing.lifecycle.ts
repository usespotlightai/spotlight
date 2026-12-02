import { InvalidHookFiringTransitionError } from '@integrations/domain/exceptions/invalid-hook-firing-transition.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const HOOK_FIRING_STATES = [
  'pending',
  'working',
  'done',
  'failed',
  'superseded',
  'skipped',
] as const;

export type HookFiringState = (typeof HOOK_FIRING_STATES)[number];

const REFUSED_TO = {
  claim: 'be claimed',
  takeStep: 'take a step',
  wait: 'take a step',
  match: 'be matched',
  stopForLoop: 'be stopped',
  retry: 'fail',
  complete: 'be worked',
  fail: 'fail',
  supersede: 'fail',
  skip: 'be skipped',
} as const;

export const refusedTo =
  (
    doing: string,
  ): ((refusal: {
    readonly from: HookFiringState;
  }) => InvalidHookFiringTransitionError) =>
  ({ from }) =>
    new InvalidHookFiringTransitionError(`cannot ${doing} while ${from}`);

export const HOOK_FIRING_LIFECYCLE = lifecycle(
  {
    name: 'hook firing',
    states: HOOK_FIRING_STATES,
    initial: ['pending'],
    transitions: {
      claim: { from: ['pending', 'working'], to: 'working' },
      takeStep: { from: ['working'], to: 'working' },
      wait: { from: ['working'], to: 'pending' },
      match: { from: ['working'], to: 'working' },
      stopForLoop: { from: ['working'], to: 'working' },
      retry: { from: ['working'], to: 'pending' },
      complete: { from: ['working'], to: 'done' },
      fail: { from: ['working'], to: 'failed' },
      supersede: { from: ['working'], to: 'superseded' },
      skip: { from: ['working'], to: 'skipped' },
    },
  },
  (refusal) => refusedTo(REFUSED_TO[refusal.event])(refusal),
);
