import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import {
  CompiledHook,
  type HookCondition,
  type HookEventInstance,
  type HookRuntimePort,
  type ListeningHook,
  type PlannedHookDefinition,
  type WrittenStep,
} from '@integrations/application/ports/hook-runtime.port';
import type { ConditionUnanswered } from '@integrations/domain/aggregates/hook-firing.aggregate';
import { dependsOnChangedPaths } from '@integrations/domain/services/changed-path-reads';
import { HookAddress } from '@integrations/domain/value-objects/hook-address.vo';
import type { WrittenBrief } from '@integrations/domain/value-objects/hook-brief.vo';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import type { HookEventName } from '@integrations/domain/value-objects/hook-event.vo';
import { HookFailure } from '@integrations/domain/value-objects/hook-failure.vo';
import type { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import type { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import type { HookStepOutcome } from '@integrations/domain/value-objects/hook-step-outcome.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { recordOfEvent } from '@integrations/infrastructure/hooks/hook-event-record';
import {
  compileHook,
  type HookIR,
  type HookStepIR,
} from '@integrations/infrastructure/hooks/hook.compile';
import {
  asJson,
  requestJson,
  requiredTextOf,
  requiredValueOf,
  type Templated,
} from '@integrations/infrastructure/integrations/templating';
import type {
  DrizzleHookDefinitionsReader,
  StoredHookDefinition,
} from '@integrations/infrastructure/persistence/drizzle/readers/hook-definitions.reader';
import {
  type CelVariables,
  sanitizedForCel,
} from '@platform/expressions/cel-variables';
import { EvaluationBudget } from '@platform/expressions/evaluation-budget';
import type {
  ConditionParts,
  ExpressionEnginePort,
} from '@platform/expressions/expression-engine.port';
import {
  ExpressionError,
  ExpressionFailedError,
  TooLargeToReadError,
} from '@platform/expressions/expression.errors';
import { isFalse, truthOf, required } from '@platform/expressions/readings';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { MOST_ADDRESS_CHARACTERS } from '@shared-kernel/domain/address-without-password';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

interface Readable {
  readonly key: HookKey;
  readonly address: HookAddress;
  readonly ir: HookIR;
}

const REMEMBERED = 256;

const UNEVALUATED_BRIEF = 'its brief could not be evaluated';

const reasoned = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const taskSeen = (instance: HookEventInstance) => ({
  id: instance.task.taskId.value,
  title: instance.task.title,
  url: instance.task.url,
  line: instance.task.line.value,
  station: instance.task.station.value,
  stationKey: instance.task.stationKey.value,
  marks: instance.task.marks,
  repositories: instance.task.repositories.map((each) => each.value),
  pullRequests: instance.task.pullRequests.map((each) => each.value),
});

const eventSeen = (instance: HookEventInstance) => ({
  ...recordOfEvent(instance.event),
  at: instance.at.toISOString(),
});

const outputOf = (outcome: HookStepOutcome): unknown =>
  outcome.status === 'waiting' ? null : outcome.output;

const unansweredAs = (
  budget: EvaluationBudget,
): ConditionUnanswered['code'] => {
  if (budget.wasTooLarge) {
    return 'too-large';
  }

  return budget.wasUnreadable ? 'errored' : 'timeout';
};

const celVariablesFor = (
  hook: Readable,
  instance: HookEventInstance,
  earlier: readonly HookStepOutcome[] = [],
  budget = new EvaluationBudget(),
): CelVariables => ({
  ...budget.asVariable,
  event: budget.during(() => sanitizedForCel(eventSeen(instance), 'event')),
  task: budget.during(() => sanitizedForCel(taskSeen(instance), 'task')),
  ...(instance.task.runId ? { run: { id: instance.task.runId.value } } : {}),
  vars: hook.ir.vars,
  hook: { key: hook.key.value, address: hook.address.toString() },
  step: Object.fromEntries(
    earlier.map((each) => [
      each.name.value,
      {
        status: each.status,
        output: budget.during(() =>
          sanitizedForCel(outputOf(each), `step.${each.name.value}.output`),
        ),
      },
    ]),
  ),
});

// A name left out without a word would change the answer of a condition that goes by the names.
const budgetOf = (hook: ListeningHook): EvaluationBudget =>
  hook.blocks
    ? EvaluationBudget.refusingReservedNames()
    : new EvaluationBudget();

// A part has to say false to count. One that fails or reads the paths says nothing.
const isFalseForAnyPaths = (
  parts: ConditionParts,
  variables: CelVariables,
): boolean => {
  switch (parts.kind) {
    case 'all':
      return parts.parts.some((each) => isFalseForAnyPaths(each, variables));
    case 'any':
      return parts.parts.every((each) => isFalseForAnyPaths(each, variables));
    case 'one':
      return (
        !dependsOnChangedPaths(parts.expression.source) &&
        isFalse(parts.expression, variables)
      );
    case 'unknown':
      return false;
  }
};

const defaultBody = (hook: Readable, instance: HookEventInstance) => ({
  hook: hook.key.value,
  on: instance.on,
  occurrence: instance.occurrence.value,
  event: eventSeen(instance),
  task: taskSeen(instance),
  run: instance.task.runId ? { id: instance.task.runId.value } : null,
});

const shown = (read: unknown): string => {
  if (read === null || read === undefined) {
    return '';
  }

  return typeof read === 'string' ||
    typeof read === 'number' ||
    typeof read === 'boolean' ||
    typeof read === 'bigint'
    ? String(read)
    : asJson(read);
};

const briefText = (brief: Templated, variables: CelVariables): string =>
  brief.parts
    .map((part) =>
      typeof part === 'string' ? part : shown(required(part, variables)),
    )
    .join('');

const brokenBecause = (problems: readonly ConfigurationProblem[]): string =>
  problems
    .map((problem) => `${problem.field.rendered} ${problem.reason}`)
    .join('; ');

const unwritable = (name: HookStepName, error: unknown): WrittenStep => ({
  kind: 'unwritable',
  name,
  failure: HookFailure.unwritable(reasoned(error)),
});

const addressOf = (text: string): URL => {
  const address = new URL(text);

  if (address.href.length > MOST_ADDRESS_CHARACTERS) {
    throw new Error(
      `its address, once encoded, has more than ${MOST_ADDRESS_CHARACTERS} characters`,
    );
  }

  return address;
};

type Identified = Pick<ListeningHook, 'id' | 'key' | 'teamId'> & {
  readonly address: HookAddress;
};

const forgetOldest = (remembered: Map<string, unknown>): void => {
  if (remembered.size > REMEMBERED) {
    const [oldest] = remembered.keys();
    remembered.delete(oldest);
  }
};

const byKey = (one: ListeningHook, other: ListeningHook): number =>
  one.key.value < other.key.value ? -1 : 1;

export class CompiledHookRuntime implements HookRuntimePort {
  private readonly compiled = new Map<string, ListeningHook>();

  private readonly readables = new WeakMap<CompiledHook, Readable>();

  // The key of a team never changes.
  private readonly teamKeys = new Map<string, string>();

  constructor(
    private readonly hooks: DrizzleHookDefinitionsReader,
    private readonly expressions: ExpressionEnginePort,
    private readonly ids: IdGeneratorPort,
    private readonly teams: TeamDirectoryPort,
  ) {}

  async listening(
    teamId: TeamId,
    on: HookEventName,
    planned: readonly PlannedHookDefinition[] = [],
  ): Promise<readonly ListeningHook[]> {
    const stored = await this.hooks.listening(teamId, on);

    const live: ListeningHook[] = [];

    for (const hook of stored) {
      if (!planned.some((each) => each.key.equals(hook.key))) {
        live.push(await this.compiledOf(hook));
      }
    }

    if (planned.length === 0) {
      return live.sort(byKey);
    }

    const teamKey = await this.teamKeyOf(teamId);
    const asPlanned = planned.flatMap(({ key, definition }) =>
      definition
        ? this.plannedOf(
            { teamId, key, address: HookAddress.of(teamKey, key) },
            definition,
            on,
          )
        : [],
    );

    return [...live, ...asPlanned].sort(byKey);
  }

  async revisionOf(teamId: TeamId, on: HookEventName): Promise<string | null> {
    const stored = await this.hooks.listening(teamId, on);

    return stored.length === 0
      ? null
      : stored.map(({ id, version }) => `${id.value}@${version}`).join(' ');
  }

  async hook(hookId: HookDefinitionId): Promise<ListeningHook | null> {
    const hook = await this.hooks.withId(hookId);

    return hook ? this.compiledOf(hook) : null;
  }

  condition(hook: ListeningHook, instance: HookEventInstance): HookCondition {
    const compiled = this.readableOf(hook);

    if (!compiled) {
      return 'does-not-hold';
    }

    if (compiled.ir.when === null) {
      return 'holds';
    }

    const budget = budgetOf(hook);
    let variables: CelVariables;

    try {
      variables = celVariablesFor(compiled, instance, [], budget);
    } catch (error) {
      if (error instanceof ExpressionError) {
        return {
          unanswered: `cannot be read, because ${error.message}`,
          code: error instanceof TooLargeToReadError ? 'too-large' : 'errored',
        };
      }

      throw error;
    }

    const truth = truthOf(compiled.ir.when, variables);

    if (truth === 'true') {
      return 'holds';
    }

    const unanswered = firstOf(budget.unanswered);

    if (unanswered) {
      return { unanswered: unanswered.reason, code: unansweredAs(budget) };
    }

    return truth === 'false' ? 'does-not-hold' : truth;
  }

  isFalseForAnyPaths(
    hook: ListeningHook,
    instance: HookEventInstance,
  ): boolean {
    const compiled = this.readableOf(hook);

    if (!compiled?.ir.whenParts) {
      return false;
    }

    const budget = budgetOf(hook);

    return (
      isFalseForAnyPaths(
        compiled.ir.whenParts,
        celVariablesFor(compiled, instance, [], budget),
      ) && budget.allAnswered
    );
  }

  written(
    hook: ListeningHook,
    step: HookStepName,
    instance: HookEventInstance,
    earlier: readonly HookStepOutcome[],
  ): WrittenStep {
    const compiled = this.readableOf(hook);
    const found = compiled?.ir.steps.find((each) => each.name === step.value);

    if (!compiled || !found) {
      return {
        kind: 'unwritable',
        name: step,
        failure: compiled
          ? HookFailure.noLongerAStep()
          : HookFailure.ofBrokenHook(),
      };
    }

    let variables: CelVariables;

    try {
      variables = celVariablesFor(compiled, instance, earlier);
    } catch (error) {
      return unwritable(step, error);
    }

    return found.kind === 'call'
      ? this.call(step, found, variables)
      : this.request(step, compiled, found, instance, variables);
  }

  briefed(
    hook: ListeningHook,
    instance: HookEventInstance,
    earlier: readonly HookStepOutcome[],
  ): WrittenBrief | null {
    const compiled = this.readableOf(hook);

    if (!compiled?.ir.brief) {
      return null;
    }

    try {
      return {
        kind: 'text',
        text: briefText(
          compiled.ir.brief,
          celVariablesFor(compiled, instance, earlier),
        ),
      };
    } catch (error) {
      return {
        kind: 'failed',
        because:
          error instanceof ExpressionFailedError
            ? error.reason
            : UNEVALUATED_BRIEF,
      };
    }
  }

  private call(
    name: HookStepName,
    step: Extract<HookStepIR, { kind: 'call' }>,
    variables: CelVariables,
  ): WrittenStep {
    try {
      return {
        kind: 'call',
        name,
        tool: ToolName.of(step.tool),
        with: requiredValueOf(step.with, variables),
      };
    } catch (error) {
      return unwritable(name, error);
    }
  }

  private request(
    name: HookStepName,
    hook: Readable,
    step: Extract<HookStepIR, { kind: 'request' }>,
    instance: HookEventInstance,
    variables: CelVariables,
  ): WrittenStep {
    try {
      return {
        kind: 'request',
        name,
        url: addressOf(requiredTextOf(step.url, variables) ?? ''),
        headers: Object.fromEntries(
          step.headers.map((header) => [
            header.name,
            requiredTextOf(header.value, variables) ?? '',
          ]),
        ),
        body: step.body
          ? requestJson(
              step.body,
              requiredValueOf(step.body, variables),
              variables,
            )
          : asJson(defaultBody(hook, instance)),
        fromNetwork: step.fromNetwork,
        placement: step.placement,
        signing: hook.ir.signing,
      };
    } catch (error) {
      return unwritable(name, error);
    }
  }

  private readableOf(hook: ListeningHook): Readable | null {
    return hook.compiled ? (this.readables.get(hook.compiled) ?? null) : null;
  }

  private async teamKeyOf(teamId: TeamId): Promise<string> {
    const known = this.teamKeys.get(teamId.value);

    if (known !== undefined) {
      return known;
    }

    const team = await this.teams.find(teamId);

    if (!team) {
      throw new InconsistentStateError(
        'team',
        `has hooks but does not exist (${teamId.value})`,
      );
    }

    this.teamKeys.set(teamId.value, team.key);
    forgetOldest(this.teamKeys);

    return team.key;
  }

  private plannedOf(
    { teamId, key, address }: Omit<Identified, 'id'>,
    definition: Readonly<Record<string, unknown>>,
    on: HookEventName,
  ): readonly ListeningHook[] {
    const read = compileHook(definition, this.expressions);
    const id = HookDefinitionId.of(this.ids.generate());

    if (!read.ok) {
      return definition.on === on
        ? [
            {
              id,
              key,
              teamId,
              blocks: false,
              broken: brokenBecause(read.problems),
              written: null,
              compiled: null,
            },
          ]
        : [];
    }

    return read.ir.on === on
      ? [this.readable({ id, key, teamId, address }, read.ir)]
      : [];
  }

  private readable(
    { id, key, teamId, address }: Identified,
    ir: HookIR,
  ): ListeningHook {
    const handle = CompiledHook.issued();

    this.readables.set(handle, { key, address, ir });

    return {
      id,
      key,
      teamId,
      blocks: ir.hook.blocks,
      broken: null,
      written: ir.hook,
      compiled: handle,
    };
  }

  private async compiledOf(hook: StoredHookDefinition): Promise<ListeningHook> {
    const key = `${hook.id.value}@${hook.version}`;
    const known = this.compiled.get(key);

    if (known) {
      return known;
    }

    const read = compileHook(hook.document, this.expressions);
    let compiled: ListeningHook;

    if (read.ok) {
      compiled = this.readable(
        {
          id: hook.id,
          key: hook.key,
          teamId: hook.teamId,
          address: HookAddress.of(await this.teamKeyOf(hook.teamId), hook.key),
        },
        read.ir,
      );
    } else {
      compiled = {
        id: hook.id,
        key: hook.key,
        teamId: hook.teamId,
        blocks: hook.blocks,
        broken: brokenBecause(read.problems),
        written: null,
        compiled: null,
      };
    }

    this.compiled.set(key, compiled);
    forgetOldest(this.compiled);

    return compiled;
  }
}
