import type { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import type { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';

export type PersonlessCaller = 'lookup' | 'hook' | 'replay';

interface ReadOnlyRule {
  readonly required: boolean;
  readonly because: string | null;
}

const READ_ONLY: Readonly<Record<PersonlessCaller, ReadOnlyRule>> = {
  lookup: {
    required: true,
    because: 'A lookup calls its tool on every event it reads',
  },
  hook: { required: false, because: null },
  replay: { required: true, because: null },
};

export const unofferedTool = (named: ToolName): string =>
  `names ${named.value}, which no integration of the team offers`;

export const personlessCallDenial = (
  caller: PersonlessCaller,
  provided: ProvidedTool,
  actsAs: ActsAs,
): string | null => {
  const named = provided.tool.value;
  const readOnly = READ_ONLY[caller];

  if (readOnly.required && !provided.readOnly) {
    const notReadOnly = `calls ${named}, which is not read-only`;

    return readOnly.because === null
      ? notReadOnly
      : `${notReadOnly}. ${readOnly.because}`;
  }

  if (provided.approval) {
    return `calls ${named}, which needs a person's approval before each call. A ${caller} cannot approve the call`;
  }

  if (actsAs.byRequester) {
    return `names ${named}, which acts as the person who started a task. A ${caller} acts as nobody`;
  }

  return null;
};
