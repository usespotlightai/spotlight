import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import type { UntrialableReasonCode } from '@work/application/contracts/untrialable-reason.contract';
import type { PlannedMemorySet } from '@work/application/ports/station-memories.port';

export const STATION_TRIALS = Symbol('STATION_TRIALS');

const TRIAL_FOLLOW_UPS = ['accepted', 'sent-back'] as const;

export type TrialFollowUp = (typeof TRIAL_FOLLOW_UPS)[number];

export interface TrialFollowUps {
  readonly accepted: boolean;
  readonly sentBack: boolean;
}

export interface TrialRequest {
  readonly runId: string;
  readonly basedOn: string;
  readonly workspaceId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly config: unknown;
  readonly repositories?: unknown;
  readonly memories: readonly PlannedMemorySet[];
  readonly followUp: TrialFollowUp | null;
  // Replays the run only up to its first ask, as work people sent back by their reply.
  readonly upToItsAsk: boolean;
}

export type TrialOrder = Omit<
  RunOrderContract,
  'requester' | 'policy' | 'workingCopy' | 'extensions' | 'tags' | 'line'
> & { readonly team: string };

export interface TrialCheckout {
  readonly path: string;
  readonly repository: string;
  readonly commit: string;
  /** The commit the original's base branch was at when it started: the trial serves its base branch there. */
  readonly base?: string;
}

export type TrialOrdering =
  | {
      readonly outcome: 'ordered';
      readonly order: TrialOrder;
      readonly fingerprint: string | null;
      readonly checkouts: readonly TrialCheckout[];
      readonly movesOnAfter: readonly string[];
      readonly blockedTools: readonly string[];
      /**
       * When the run the trial replays started, by the runner's clock where its journal tells: the trial works against
       * its remotes as they were then, and git's commit times are on that clock.
       */
      readonly asOf: Date | null;
    }
  | {
      readonly outcome: 'untrialable';
      readonly reason: UntrialableReasonCode;
      readonly description: string;
    };

export interface StationTrialsPort {
  followUpsOf(basedOn: string): Promise<TrialFollowUps | null>;

  order(request: TrialRequest): Promise<TrialOrdering>;

  withdraw(runId: string): Promise<void>;
}
