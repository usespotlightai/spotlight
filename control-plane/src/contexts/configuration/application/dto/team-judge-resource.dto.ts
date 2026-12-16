import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';

export interface TeamJudgeResourceDto {
  readonly id: string;
  readonly version: number;
  readonly address: string;
  readonly teamId: string;
  readonly harness: string;
  readonly profile: string;
  readonly model: string;
  readonly effort: string;
  readonly warnings: readonly ConfigurationProblem[];
}
