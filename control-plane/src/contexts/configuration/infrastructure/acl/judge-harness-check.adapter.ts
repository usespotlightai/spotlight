import type {
  JudgeHarnessCheck,
  JudgeHarnessProblem,
} from '@configuration/domain/services/judge-harness-check';
import type { JudgeChoice } from '@configuration/domain/value-objects/judge-choice.vo';
import type { HarnessCommandsPort } from '@runs/application/ports/harness-commands.port';

export const JUDGE_HARNESS_CHECK = Symbol('JUDGE_HARNESS_CHECK');

export class JudgeHarnesses implements JudgeHarnessCheck {
  constructor(private readonly commands: HarnessCommandsPort) {}

  problemOf(choice: JudgeChoice): JudgeHarnessProblem | null {
    return this.commands.problemOf({
      harness: choice.harness.value,
      model: choice.model.value,
      effort: choice.effort.value,
    });
  }
}
