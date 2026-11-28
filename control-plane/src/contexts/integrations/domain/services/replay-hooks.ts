import {
  personlessCallDenial,
  unofferedTool,
} from '@integrations/domain/services/personless-calls';
import type { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import type { HookStep } from '@integrations/domain/value-objects/hook.vo';
import type { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';

export interface ResolvedStep {
  readonly step: HookStep;
  readonly offered: {
    readonly provided: ProvidedTool;
    readonly actsAs: ActsAs;
  } | null;
}

const stepDenial = ({ step, offered }: ResolvedStep): string | null => {
  const named = `Step ${step.name.value}`;

  if (step.kind === 'request') {
    return `${named} sends a request, and a replay sends none.`;
  }

  const denial = offered
    ? personlessCallDenial('replay', offered.provided, offered.actsAs)
    : unofferedTool(step.tool);

  return denial === null ? null : `${named} ${denial}.`;
};

export const replayDenial = (steps: readonly ResolvedStep[]): string | null => {
  for (const each of steps) {
    const denial = stepDenial(each);

    if (denial !== null) {
      return denial;
    }
  }

  return null;
};
