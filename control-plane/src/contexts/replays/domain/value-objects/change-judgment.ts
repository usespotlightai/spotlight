import type { CitedReason } from '@replays/domain/value-objects/judge-verdict.vo';
import type { JudgingFailureCode } from '@replays/domain/value-objects/judging-failure.vo';

export interface JudgedChange {
  readonly judged: true;
  readonly reference: boolean;
  readonly claimResults: readonly boolean[];
  /** The claims that do not apply to the task, by index. */
  readonly inapplicable: readonly number[];
  readonly reasons: readonly CitedReason[];
  readonly guidance: string | null;
  readonly model: string;
}

export interface Unjudged {
  readonly judged: false;
  readonly failure: JudgingFailureCode;
}

export type ChangeJudgment = JudgedChange | Unjudged;
