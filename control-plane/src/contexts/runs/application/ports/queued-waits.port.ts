import type { RunWaitFact } from '@runs/application/ports/run-facts.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const QUEUED_WAITS = Symbol('QUEUED_WAITS');

type TurnReasonFact = Extract<
  RunWaitFact['reason'],
  'hosts-pull' | 'no-pool-has-room'
>;

// Why a queued run waits, and whether it only waits its turn: such a run starts without anyone's help.
export type QueuedWaitFact =
  | (RunWaitFact & {
      readonly itsTurn: true;
      readonly reason: TurnReasonFact;
    })
  | (RunWaitFact & {
      readonly itsTurn: false;
      readonly reason: Exclude<RunWaitFact['reason'], TurnReasonFact>;
    });

export interface QueuedWaitsPort {
  /** Why the queued ones of these runs wait, read without the specs and evidence of the runs, for a page that polls. */
  waitsOf(runIds: readonly RunId[]): Promise<readonly QueuedWaitFact[]>;
}
