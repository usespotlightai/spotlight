import type {
  AgentCompilerPort,
  AgentParseResult,
} from '@agents/application/ports/agent-compiler.port';
import type { HarnessesPort } from '@agents/application/ports/harnesses.port';
import {
  AgentProblems,
  AGENTS_PATH,
} from '@agents/application/rendering/agent-problems';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import { AgentLook } from '@agents/domain/value-objects/agent-look.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { TaskPolicy } from '@agents/domain/value-objects/task-policy.vo';
import { ToolGrant } from '@agents/domain/value-objects/tool-grant.vo';
import {
  madeBy,
  problemsIn,
  refinedBy,
} from '@platform/definitions/definition-schema';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { z } from 'zod';

const routineSchema = z
  .object({
    key: z.string(),
    cron: z.string().nullish(),
    timezone: z.string().nullish(),
    on: z.string().nullish(),
    match: z.record(z.string(), z.string()).nullish(),
    instruction: z.string(),
  })
  .strict();

type WrittenRoutine = z.infer<typeof routineSchema>;

const WAKES =
  'must have either cron, with an optional timezone, or on, with an optional match';

const triggerOf = (
  { cron, timezone, on, match }: WrittenRoutine,
  calendar: RoutineCalendar,
): RoutineTrigger => {
  const matches = Object.keys(match ?? {}).length > 0;

  if (typeof cron === 'string' && typeof on !== 'string' && !matches) {
    return RoutineTrigger.schedule(
      { cron, timezone: timezone ?? undefined },
      calendar,
    );
  }

  if (
    typeof on === 'string' &&
    typeof cron !== 'string' &&
    typeof timezone !== 'string'
  ) {
    return RoutineTrigger.event({ event: on, match: match ?? undefined });
  }

  throw new Error(WAKES);
};

const schemaFor = (calendar: RoutineCalendar) => {
  const routineOf = (written: WrittenRoutine): RoutineDefinition =>
    RoutineDefinition.of({
      key: written.key,
      trigger: triggerOf(written, calendar),
      instruction: written.instruction,
    });

  return z.object({
    key: madeBy(AgentKey.of).transform(AgentKey.of),
    name: madeBy(AgentName.of).transform(AgentName.of),
    role: madeBy(AgentRole.of).default('').transform(AgentRole.of),
    avatar: z
      .object({ shape: z.string(), color: z.string() })
      .strict()
      .superRefine(refinedBy(AgentLook.of))
      .transform(AgentLook.of)
      .nullish(),
    prompt: madeBy(AgentPrompt.of).default('').transform(AgentPrompt.of),
    harness: madeBy(HarnessId.of).transform(HarnessId.of).nullish(),
    model: madeBy(HarnessModel.of).transform(HarnessModel.of).nullish(),
    effort: madeBy(Effort.of).transform(Effort.of).nullish(),
    repositories: z
      .array(madeBy(Repository.of).transform(Repository.of))
      .nullish(),
    tools: z.array(madeBy(ToolGrant.of).transform(ToolGrant.of)).default([]),
    tasks: z
      .object({
        lines: z.array(madeBy(LineKey.of).transform(LineKey.of)).default([]),
        file: z.string().optional(),
        maxOpen: z.number().optional(),
      })
      .strict()
      .default({ lines: [] })
      .superRefine(refinedBy(TaskPolicy.withDefaults))
      .transform(TaskPolicy.withDefaults),
    monthlyCeiling: z
      .number()
      .superRefine(refinedBy(MonthlyCeiling.of))
      .default(MonthlyCeiling.byDefault.dollars)
      .transform(MonthlyCeiling.of),
    routines: z
      .array(
        routineSchema.superRefine(refinedBy(routineOf)).transform(routineOf),
      )
      .default([]),
  });
};

export class AgentCompiler implements AgentCompilerPort {
  private readonly schema: ReturnType<typeof schemaFor>;

  constructor(
    private readonly harnesses: HarnessesPort,
    calendar: RoutineCalendar,
  ) {
    this.schema = schemaFor(calendar);
  }

  compile(input: unknown): AgentParseResult {
    const read = this.schema.safeParse(input);

    if (!read.success) {
      return { ok: false, problems: problemsIn(AGENTS_PATH, read.error) };
    }

    const {
      avatar,
      harness = null,
      model,
      effort,
      repositories,
      ...rest
    } = read.data;
    const known = this.harnesses.known();

    if (harness && !known.some((each) => each.equals(harness))) {
      return {
        ok: false,
        problems: [
          AgentProblems.unknownHarness(known.map((each) => each.value)),
        ],
      };
    }

    return {
      ok: true,
      definition: {
        ...rest,
        look: avatar ?? null,
        harness: harness ?? null,
        model: model ?? null,
        effort: effort ?? null,
        repositories: repositories ?? null,
      },
    };
  }
}
