import type { DefinedIntegration } from '@integrations/application/ports/defined-integrations.port';
import type { IntegrationRuntimePort } from '@integrations/application/ports/integration-runtime.port';
import { offeredHookStepTool } from '@integrations/application/services/hook-step-tools';
import {
  replayDenial,
  type ResolvedStep,
} from '@integrations/domain/services/replay-hooks';
import type { Hook } from '@integrations/domain/value-objects/hook.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const replayDenialOf = async (
  integrations: IntegrationRuntimePort,
  definitions: readonly DefinedIntegration[],
  hook: Hook,
  teamId: TeamId,
): Promise<string | null> => {
  if (hook.event.name !== 'run.starting') {
    return `Hook ${hook.key.value} runs on ${hook.event.name}, and a replay runs only run.starting hooks.`;
  }

  const steps: ResolvedStep[] = await Promise.all(
    hook.steps.map(async (step) => {
      const resolved =
        step.kind === 'call'
          ? await offeredHookStepTool(
              integrations,
              definitions,
              step.tool,
              teamId,
            )
          : null;

      return {
        step,
        offered: resolved
          ? {
              provided: resolved.provided,
              actsAs: resolved.integration.actsAs,
            }
          : null,
      };
    }),
  );

  return replayDenial(steps);
};
