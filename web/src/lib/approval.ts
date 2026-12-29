import type {
  InboxApprovalInputResponseDto,
  InboxApprovalResponseDto,
} from '@/lib/api';
import {
  type ApprovalStatus,
  DISMISSED,
  NO_LONGER_APPLIES,
} from '@/lib/approval-status';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

export type Approval = InboxApprovalResponseDto;

export type ApprovalInput = InboxApprovalInputResponseDto;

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
    ? approval.askedOf.name || t('inbox.approval.unnamedApprover')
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

const ENDED = /[.!?]+$/;

const questionOf = (intent: string): string => {
  const words = intent.replace(ENDED, '');

  const asked = `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

  // A … at the end stays: Spotlight may have cut the reason there, and nobody should take it for the whole.
  return asked.endsWith('…') ? asked : `${asked}?`;
};

export const statusOf = (
  approval: Approval,
  outdated: boolean,
): ApprovalStatus =>
  outdated && approval.status === 'pending' ? 'dismissed' : approval.status;

export const titleOf = (approval: Approval, outdated = false): string => {
  if (approval.status === 'approved') {
    return approval.edited
      ? t('inbox.approval.approvedWithChanges')
      : t('inbox.approval.approved');
  }

  if (approval.status === 'dismissed') {
    return DISMISSED;
  }

  if (outdated) {
    return NO_LONGER_APPLIES;
  }

  return nonEmpty(approval.intent)
    ? questionOf(approval.intent)
    : t('inbox.approval.approveQuestion');
};

export const whyAsked = (approval: Approval): string | null =>
  nonEmpty(approval.intent) ? null : approval.because;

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
