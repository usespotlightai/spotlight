/** What the team paid a run for. */
export const SPEND_PURPOSES = [
  'task-runs',
  'agent-chats',
  'change-review',
  'judging',
  'replays',
  'searches',
  'memory',
  'maintenance',
  'other',
] as const;

export type SpendPurpose = (typeof SPEND_PURPOSES)[number];

/**
 * Where a run's spend came from: its requester as `<owner>.<kind>`, or
 * `assist.<purpose>` for an assist session, such as `assist.insights.judge`.
 */
export type SpendSource = string;

export const TASK_RUN_SOURCE: SpendSource = 'work.task';

export const AGENT_CHAT_SOURCE: SpendSource = 'work.chat';

const ASSIST = 'assist';

const WORK = 'work';

const EXACT = new Map<SpendSource, SpendPurpose>([
  [TASK_RUN_SOURCE, 'task-runs'],
  [AGENT_CHAT_SOURCE, 'agent-chats'],
  ['replays.replay', 'replays'],
  ['replays.search', 'searches'],
]);

const JUDGES = new Set([
  'replays.change-judge',
  'replays.side-by-side-judge',
  'insights.judge',
]);

const BY_CONTEXT = new Map<string, SpendPurpose>([
  ['change-review', 'change-review'],
  ['memory', 'memory'],
  ['maintenance', 'maintenance'],
]);

/** The stations' and Agent chats' runs, which insights counts from their own facts. */
export const countedFromWork = (requester: {
  readonly owner: string;
}): boolean => requester.owner === WORK;

/** A run comes from the purpose its owner names, such as an assist session's, or else from its requester's kind. */
export const spendSourceOf = (
  requester: { readonly owner: string; readonly kind: string },
  purpose: string | null,
): SpendSource => `${requester.owner}.${purpose ?? requester.kind}`;

export const spendPurposeOf = (source: SpendSource): SpendPurpose => {
  const exact = EXACT.get(source);

  if (exact) {
    return exact;
  }

  const [owner = '', context = ''] = source.split('.');

  if (owner === ASSIST) {
    const purpose = source.slice(ASSIST.length + 1);

    return JUDGES.has(purpose)
      ? 'judging'
      : (BY_CONTEXT.get(context) ?? 'other');
  }

  return BY_CONTEXT.get(owner) ?? 'other';
};
