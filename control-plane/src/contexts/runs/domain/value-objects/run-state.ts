import type { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import type {
  KeptTurn,
  PendingTurn,
} from '@runs/domain/value-objects/run-turn.vo';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import type { RunnerReservation } from '@shared-kernel/domain/value-objects/runner-reservation.vo';

export const RUN_STATES = [
  'queued',
  'claimed',
  'suspended',
  'completed',
  'failed',
  'cancelled',
] as const;

export type RunState = (typeof RUN_STATES)[number];

export const LEASED_RUN_STATES = [
  'claimed',
] as const satisfies readonly RunState[];

export const isLeasedState = (state: RunState): boolean =>
  (LEASED_RUN_STATES as readonly RunState[]).includes(state);

export const TERMINAL_RUN_STATES = [
  'completed',
  'failed',
  'cancelled',
] as const satisfies readonly RunState[];

export const OPEN_RUN_STATES = RUN_STATES.filter(
  (state): state is Exclude<RunState, (typeof TERMINAL_RUN_STATES)[number]> =>
    !(TERMINAL_RUN_STATES as readonly RunState[]).includes(state),
);

export interface StartedIn {
  readonly ranIn: RunnerImage;
  readonly at: Date;
}

export interface RunSoFar {
  readonly started: StartedIn | null;
  readonly stopRequestedAt: Date | null;
}

interface RunEnd extends RunSoFar {
  readonly outcome: RunOutcome;
  readonly endedAt: Date;
  readonly by: RunnerId | null;
}

export type RunStage = StateOf<
  RunState,
  {
    queued: { readonly reservation: RunnerReservation | null };
    claimed: RunSoFar & {
      readonly by: RunnerId;
      readonly leaseExpiresAt: Date;
    };
    suspended: Omit<RunSoFar, 'stopRequestedAt'> & {
      readonly outcome: RunOutcome;
    } & (
        | {
            readonly turn: PendingTurn;
            readonly stopRequestedAt: Date | null;
          }
        | { readonly turn: KeptTurn; readonly stopRequestedAt: null }
      );
    completed: RunEnd;
    failed: RunEnd;
    cancelled: RunEnd;
  }
>;

export const NOTHING_SO_FAR: RunSoFar = {
  started: null,
  stopRequestedAt: null,
};

export const soFarIn = (stage: RunStage): RunSoFar =>
  stage.kind === 'queued'
    ? NOTHING_SO_FAR
    : {
        started: stage.started,
        stopRequestedAt: stage.stopRequestedAt,
      };

export const isActive = (state: RunState): boolean =>
  state === 'queued' || isLeasedState(state);

const stopRequestedIn = (stage: RunStage): boolean =>
  soFarIn(stage).stopRequestedAt !== null;

export const isStopping = (stage: RunStage): boolean =>
  (stage.kind === 'claimed' || stage.kind === 'suspended') &&
  stage.stopRequestedAt !== null;

export const isWorking = (stage: RunStage): boolean =>
  isActive(stage.kind) && !stopRequestedIn(stage);

export const resumable = (stage: RunStage): boolean =>
  stage.kind === 'suspended' &&
  stage.stopRequestedAt === null &&
  !stage.turn.pending;

const PROGRESSES = ['queued', 'in-progress', 'stopping'] as const;

export type Progress = (typeof PROGRESSES)[number];

export const progressOf = (stage: RunStage): Progress | null => {
  if (isStopping(stage)) {
    return 'stopping';
  }

  if (stage.kind === 'queued') {
    return 'queued';
  }

  return stage.kind === 'claimed' ||
    (stage.kind === 'suspended' && stage.turn.pending)
    ? 'in-progress'
    : null;
};
