import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ResourceCreated } from '@shared-kernel/application/dto/resource-outcomes.dto';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';

export type SearchCandidateProposed =
  | {
      readonly outcome: 'proposed';
      readonly candidateId: string;
      readonly name: string;
      readonly replayId: string;
    }
  | {
      readonly outcome: 'invalid';
      readonly problems: readonly ConfigurationProblem[];
    };

export interface ChangedDependency {
  readonly kind:
    | 'secret'
    | 'skill'
    | 'harness-profile'
    | 'integration'
    | 'hook';
  readonly key: string;
}

export type ReplayCheckStartedOutcome =
  | ResourceCreated
  | { readonly outcome: 'reused'; readonly id: string }
  | {
      readonly outcome: 'unchanged';
      readonly scoringPinnedToLive: readonly string[];
    }
  | {
      readonly outcome: 'dependency-changed';
      readonly changed: readonly ChangedDependency[];
    }
  | NoRunsToReplay
  | CheckCeilingTooLow
  | NotNewestPush;

// The commit has no check that runs or decided, and a later push of its pull request is there: no check starts for it.
export interface NotNewestPush {
  readonly outcome: 'not-newest-push';
  readonly commit: string | null;
  readonly pullRequest: number | null;
}

// Its ceiling cannot pay for the paired tasks the gain test needs.
export interface CheckCeilingTooLow {
  readonly outcome: 'ceiling-too-low';
  readonly ceiling: Money;
  // Its runs and judging them, which the ceiling pays for together.
  readonly needed: Money;
  // The part of needed that judges those runs; null until the station's judge is priced.
  readonly judging: Money | null;
  // The raise a config pull request would propose, for a written ceiling Spotlight may raise.
  readonly raise: CeilingRaise | null;
}

export interface NoRunsToReplay {
  readonly outcome: 'no-runs-to-replay';
  readonly stationKey: string;
  readonly set: 'none' | 'empty';
}

export interface FailureCauseRecorded {
  readonly taskId: string;
  readonly cause: string;
  readonly replayRunId: string;
}
