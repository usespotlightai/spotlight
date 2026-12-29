import type {
  WakeUpCauseView,
  WakeUpPlaceView,
} from '@agents/application/contracts/wake-up.contract';
import type {
  WakeUpResult,
  WakeUpState,
} from '@agents/domain/value-objects/wake-up-state';

/** One time that an agent started something by itself, or was about to. */
export interface WakeUpDto {
  readonly id: string;
  readonly place: WakeUpPlaceView;
  readonly causes: readonly WakeUpCauseView[];
  readonly state: WakeUpState;
  readonly outcome: WakeUpResult | null;
  readonly runId: string | null;
  readonly requestedAt: Date;
  readonly closedAt: Date | null;
}

/** What an agent spent this month on work that nobody asked for. */
export interface AgentSpendingDto {
  // As in 2027-01, in UTC.
  readonly month: string;
  readonly spent: number;
  // A run this month had no known price.
  readonly estimated: boolean;
  readonly ceiling: number;
  readonly atCeiling: boolean;
  // Close to its ceiling: what is left is kept for questions of tasks. Never while it is at its ceiling.
  readonly resting: boolean;
  // When the next month begins.
  readonly startsAgainAt: Date;
}
