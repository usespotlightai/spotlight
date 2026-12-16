import type { TeamJudgeField } from '@configuration/domain/exceptions/invalid-team-judge.error';
import type { JudgeChoice } from '@configuration/domain/value-objects/judge-choice.vo';

export interface JudgeHarnessProblem {
  readonly field: Exclude<TeamJudgeField, 'profile'>;
  readonly reason: string;
}

/** Why no runner can start the judge's harness, model and effort, or null when one can. */
export interface JudgeHarnessCheck {
  problemOf(choice: JudgeChoice): JudgeHarnessProblem | null;

  /** The names of the workspace secrets the harness signs in with, which runs give it whatever its profile says. */
  keysOf(harness: string): readonly string[];
}
