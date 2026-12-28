import type {
  DefinedIntegration,
  DefinedIntegrationsPort,
} from '@integrations/application/ports/defined-integrations.port';
import type { HookCompilerPort } from '@integrations/application/ports/hook-compiler.port';
import type { HookResourcesPort } from '@integrations/application/ports/hook-resources.port';
import type { HookRuntimePort } from '@integrations/application/ports/hook-runtime.port';
import type { IntegrationRuntimePort } from '@integrations/application/ports/integration-runtime.port';
import { hookAt } from '@integrations/application/rendering/hook-problems';
import { hookToSave } from '@integrations/application/services/hooks-to-save';
import { replayDenialOf } from '@integrations/application/services/replay-denials';
import type { DefinitionDocument } from '@integrations/domain/value-objects/definition-document.vo';
import type { Hook } from '@integrations/domain/value-objects/hook.vo';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export interface PlannedHookInput {
  readonly key: string;
  readonly definition: Readonly<Record<string, unknown>> | null;
  readonly removed: boolean;
}

export interface PlannedHookReading {
  readonly key: string;
  readonly problems: readonly ConfigurationProblem[];
  readonly replayable: boolean;
  readonly document: DefinitionDocument | null;
}

type Read =
  | { readonly hook: Hook | null; readonly document: DefinitionDocument | null }
  | { readonly problems: readonly ConfigurationProblem[] };

export class PlannedHookReadings {
  constructor(
    private readonly compiler: HookCompilerPort,
    private readonly runtime: HookRuntimePort,
    private readonly resources: HookResourcesPort,
    private readonly defined: DefinedIntegrationsPort,
    private readonly integrations: IntegrationRuntimePort,
  ) {}

  async read(
    teamId: TeamId,
    planned: readonly PlannedHookInput[],
  ): Promise<readonly PlannedHookReading[]> {
    if (planned.length === 0) {
      return [];
    }

    const [definitions, starting, records] = await Promise.all([
      this.defined.ofTeam(teamId),
      this.runtime.listening(teamId, 'run.starting'),
      this.resources.ofTeam(teamId),
    ]);
    const replayable = (hook: Hook | null) =>
      this.replayable(hook, definitions, teamId);

    return Promise.all(
      planned.map(async (each): Promise<PlannedHookReading> => {
        const read = this.compiled(each);

        if ('problems' in read) {
          return {
            key: each.key,
            problems: read.problems,
            replayable: false,
            document: null,
          };
        }

        const isLive = records.some((record) => record.key === each.key);
        const live =
          starting.find((hook) => hook.key.value === each.key)?.written ?? null;
        const [asPlanned, asLive] = await Promise.all([
          each.removed || replayable(read.hook),
          !isLive || replayable(live),
        ]);

        return {
          key: each.key,
          problems: [],
          replayable: asPlanned && asLive,
          document: each.removed ? null : read.document,
        };
      }),
    );
  }

  private compiled(planned: PlannedHookInput): Read {
    if (planned.definition === null) {
      return { hook: null, document: null };
    }

    const parsed = hookToSave(this.compiler, planned.definition);

    if (!parsed.ok) {
      return { problems: parsed.problems };
    }

    if (parsed.hook.key.value !== planned.key) {
      return {
        problems: [
          ConfigurationProblem.of({
            path: hookAt(planned.key),
            at: FieldPath.of(['key']),
            reason: `is ${parsed.hook.key.value}, but the plan changes hook ${planned.key}`,
          }),
        ],
      };
    }

    return { hook: parsed.hook, document: parsed.document };
  }

  private async replayable(
    hook: Hook | null,
    definitions: readonly DefinedIntegration[],
    teamId: TeamId,
  ): Promise<boolean> {
    return (
      hook !== null &&
      (await replayDenialOf(this.integrations, definitions, hook, teamId)) ===
        null
    );
  }
}
