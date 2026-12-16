import type {
  JudgeHarnessCheck,
  JudgeHarnessProblem,
} from '@configuration/domain/services/judge-harness-check';
import type { JudgeChoice } from '@configuration/domain/value-objects/judge-choice.vo';
import type { HarnessCommandsPort } from '@runs/application/ports/harness-commands.port';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';

export const JUDGE_HARNESS_CHECK = Symbol('JUDGE_HARNESS_CHECK');

export class JudgeHarnesses implements JudgeHarnessCheck {
  constructor(
    private readonly commands: HarnessCommandsPort,
    private readonly launch: Pick<HarnessLaunchPort, 'catalogue'>,
  ) {}

  problemOf(choice: JudgeChoice): JudgeHarnessProblem | null {
    return this.commands.problemOf({
      harness: choice.harness.value,
      model: choice.model.value,
      effort: choice.effort.value,
    });
  }

  keysOf(harness: string): readonly string[] {
    return (
      this.launch.catalogue().find((each) => each.id === harness)
        ?.harnessKeys ?? []
    );
  }
}
