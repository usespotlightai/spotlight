import type {
  InboxApprovalInputResponseDto,
  InboxApprovalResponseDto,
} from '@/lib/api';
import { WAITING_FOR_APPROVAL } from '@/lib/approval-status';
import { nonEmpty } from '@/lib/non-empty';

export type Approval = InboxApprovalResponseDto;

export type ApprovalInput = InboxApprovalInputResponseDto;

export type ApprovalMode = 'viewing' | 'editing' | 'dismissing';

export type ApprovalAnswer = {
  readonly approve: boolean;
  readonly body: string;
  readonly inputs?: readonly ApprovalInput[];
};

export type AskDecision = ApprovalAnswer & { readonly ask: number };

const CODE_INPUTS = new Set(['command', 'cmd', 'script', 'query', 'sql']);

const HARNESS_TITLE = 'title';

const isStructured = (value: string): boolean => {
  const written = value.trim();

  if (!written.startsWith('{') && !written.startsWith('[')) {
    return false;
  }

  try {
    const read: unknown = JSON.parse(written);

    return typeof read === 'object' && read !== null;
  } catch {
    return false;
  }
};

export const approvedOnlyBy = (
  approval: Approval,
  viewerId: string | null,
): string | null =>
  approval.askedOf && approval.askedOf.id !== viewerId
    ? approval.askedOf.name || 'the person it was asked of'
    : null;

export const editable = (approval: Approval): boolean =>
  approval.kind === 'tool-call' && approval.inputs.length > 0;

export const readsAsCode = (
  approval: Approval,
  input: ApprovalInput,
): boolean =>
  approval.kind === 'harness-permission'
    ? input.name !== HARNESS_TITLE || approval.name.endsWith(' execute')
    : CODE_INPUTS.has(input.name.toLowerCase()) || isStructured(input.value);

const SENTENCE_LIMIT = 60;

export const inSentence = (approval: Approval, input: ApprovalInput): boolean =>
  !readsAsCode(approval, input) &&
  input.value.length <= SENTENCE_LIMIT &&
  !input.value.includes('\n');

export const labelOf = (
  approval: Approval,
  input: ApprovalInput,
): string | null =>
  approval.kind === 'harness-permission' && input.name === HARNESS_TITLE
    ? null
    : input.name;

export const shownInputs = (approval: Approval): readonly ApprovalInput[] =>
  approval.edited ?? approval.inputs;

export const changedNames = (approval: Approval): ReadonlySet<string> => {
  const asked = new Map(approval.inputs.map((each) => [each.name, each.value]));

  return new Set(
    (approval.edited ?? [])
      .filter((each) => asked.get(each.name) !== each.value)
      .map((each) => each.name),
  );
};

export const differs = (
  asked: readonly ApprovalInput[],
  edits: Readonly<Record<string, string>>,
): boolean =>
  asked.some((each) => (edits[each.name] ?? each.value) !== each.value);

export const blanked = (
  asked: readonly ApprovalInput[],
  edits: Readonly<Record<string, string>>,
): boolean =>
  asked.some(
    (each) =>
      each.value.trim() !== '' &&
      (edits[each.name] ?? each.value).trim() === '',
  );

const ENDED = /[.!?…]$/;

const sentence = (words: string): string =>
  ENDED.test(words) ? words : `${words}.`;

export const titleOf = (approval: Approval): string => {
  if (approval.status === 'approved') {
    return approval.edited
      ? 'Request approved with changes'
      : 'Request approved';
  }

  return approval.status === 'dismissed'
    ? 'Request dismissed'
    : WAITING_FOR_APPROVAL;
};

export const askedFor = (approval: Approval): string => {
  const wanted = approval.intent ?? `use ${approval.name}`;

  if (approval.edited) {
    return `Spotlight asked to ${wanted}. You edited its inputs.`;
  }

  return nonEmpty(approval.intent)
    ? sentence(`Spotlight would like to ${approval.intent}`)
    : `Spotlight would like to use ${approval.name}. ${approval.because}`;
};

export const copyText = (approval: Approval): string => {
  const inputs = shownInputs(approval);
  const title = inputs.find((each) => each.name === HARNESS_TITLE);

  if (approval.kind === 'harness-permission' && title) {
    return title.value;
  }

  return inputs.length === 1
    ? (inputs[0]?.value ?? '')
    : inputs.map((each) => `${each.name}: ${each.value}`).join('\n');
};
