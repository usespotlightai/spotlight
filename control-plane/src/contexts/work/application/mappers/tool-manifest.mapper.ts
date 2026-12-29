import type { ToolManifestShape } from '@runs/application/contracts/run-spec.contract';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { APPROVAL_INTENT_INPUT } from '@shared-kernel/domain/value-objects/approval-intent-input';
import { LONGEST_APPROVAL_INTENT } from '@work/domain/value-objects/approval-intent.vo';
import { standsInForATrial } from '@work/domain/value-objects/built-in-tools';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';

const descriptionOf = (declared: DeclaredTool): string =>
  declared.approval
    ? [
        declared.description,
        `Needs a person’s approval before it runs: ${declared.approval.because} Using it asks them and does nothing else, so hand over and wait for their answer.`,
        `Say what you want to do with --${APPROVAL_INTENT_INPUT}; the person reads it first.`,
      ].join(' ')
    : declared.description;

const INTENT = {
  name: APPROVAL_INTENT_INPUT,
  schema: { type: 'string' },
  description: `What you want to do and why it needs a person, as one phrase of at most ${LONGEST_APPROVAL_INTENT} characters that completes “Spotlight would like to …”, in the words of the reason above, as in: post the drain summary on ENG-412, publicly under the team’s name`,
  required: false,
  defaulted: false,
  stdin: false,
};

export const toolManifestOf = (declared: DeclaredTool): ToolManifestShape => ({
  name: declared.tool.called,
  description: descriptionOf(declared),
  inputs: [
    ...declared.inputs.map((each) => ({
      name: each.name,
      schema: each.schema.written,
      ...(nonEmpty(each.description) ? { description: each.description } : {}),
      required: each.required,
      defaulted: each.defaulted,
      stdin: each.stdin,
    })),
    ...(declared.approval ? [INTENT] : []),
  ],
  approval: declared.approval ? { because: declared.approval.because } : null,
  ...(nonEmpty(declared.providedBy)
    ? { integration: declared.providedBy }
    : {}),
  ...(declared.inferredOutput ? { output: declared.inferredOutput } : {}),
  ...(declared.callableInIsolatedRun ? { readOnly: true as const } : {}),
});

// A trial's tool its runner answers with a stand-in says so, so the run still acts only on itself (R11-P1-90).
export const trialToolManifestOf = (
  declared: DeclaredTool,
): ToolManifestShape => ({
  ...toolManifestOf(declared),
  ...(standsInForATrial(declared.tool) ? { standIn: true as const } : {}),
});
