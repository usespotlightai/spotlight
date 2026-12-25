import { t } from '@/lib/i18n';
import type { JournalStep } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';

const TOOL_VERBS = new Map<string | null, string>([
  ['read', t('inbox.journalStep.read')],
  ['edit', t('inbox.journalStep.edited')],
  ['write', t('inbox.journalStep.wrote')],
  ['create', t('inbox.journalStep.created')],
  ['execute', t('inbox.journalStep.ran')],
  ['search', t('inbox.journalStep.searched')],
  ['grep', t('inbox.journalStep.grepped')],
  ['web', t('inbox.journalStep.fetched')],
  ['fetch', t('inbox.journalStep.fetched')],
  ['mcp', t('inbox.journalStep.called')],
]);

const KIND_VERBS = new Map<JournalStep['kind'], string>([
  ['thought', t('inbox.journalStep.thought')],
  ['planned', t('inbox.journalStep.planned')],
  ['hook', t('inbox.journalStep.ran')],
  ['subagent', t('inbox.journalStep.delegated')],
  ['waited', t('inbox.journalStep.waitedFor')],
  ['lost', t('inbox.journalStep.stopped')],
  ['reminded', t('inbox.journalStep.reminded')],
  ['turn', t('inbox.journalStep.continuedOnItsOwn')],
]);

const PROSE_KINDS = new Set<JournalStep['kind']>([
  'thought',
  'planned',
  'subagent',
  'reminded',
]);

const TOOL_DOING = new Map<string | null, string>([
  ['read', t('inbox.journalStep.reading')],
  ['edit', t('inbox.journalStep.editing')],
  ['write', t('inbox.journalStep.writing')],
  ['create', t('inbox.journalStep.creating')],
  ['execute', t('inbox.journalStep.running')],
  ['search', t('inbox.journalStep.searching')],
  ['grep', t('inbox.journalStep.searching')],
  ['web', t('inbox.journalStep.fetching')],
  ['fetch', t('inbox.journalStep.fetching')],
  ['mcp', t('inbox.journalStep.calling')],
]);

const KIND_DOING = new Map<JournalStep['kind'], string>([
  ['planned', t('inbox.journalStep.planning')],
  ['hook', t('inbox.journalStep.running')],
  ['subagent', t('inbox.journalStep.delegating')],
  ['waited', t('inbox.journalStep.waitingFor')],
  ['reminded', t('inbox.journalStep.reminding')],
]);

const TOOL_TITLES = new Map<string | null, readonly string[]>([
  ['read', ['Read']],
  ['edit', ['Edit']],
  ['write', ['Write']],
  ['create', ['Create']],
  ['search', ['Search', 'Find', 'Glob']],
  ['grep', ['Grep', 'grep']],
  ['fetch', ['Fetch']],
  ['web', ['Fetch']],
]);

const withoutToolName = (step: JournalStep): string => {
  const named = TOOL_TITLES.get(step.tool)?.find(
    (name) => step.text === name || step.text.startsWith(`${name} `),
  );

  return nonEmpty(named)
    ? step.text.slice(named.length).trimStart()
    : step.text;
};

const verbFor = (step: JournalStep): string =>
  KIND_VERBS.get(step.kind) ??
  TOOL_VERBS.get(step.tool) ??
  t('inbox.journalStep.used');

export interface ShownStep {
  readonly keyword: string;
  readonly detail: string;
  readonly label: string;
  readonly body: string | null;
  readonly prose: boolean;
  readonly terminal: boolean;
}

const delegatedOf = (step: JournalStep): string | null =>
  [
    nonEmpty(step.input)
      ? t('inbox.journalStep.asked', { input: step.input })
      : null,
    step.detail,
    nonEmpty(step.output)
      ? t('inbox.journalStep.answered', { output: step.output })
      : null,
  ]
    .filter(Boolean)
    .join('\n\n') || null;

const bodyOf = (step: JournalStep, detail: string): string | null => {
  if (step.kind === 'subagent') {
    return delegatedOf(step);
  }
  if (step.kind !== 'thought') {
    return step.detail;
  }

  return step.text.length > detail.length ? step.text : null;
};

export const shownStep = (step: JournalStep): ShownStep => {
  const prose = PROSE_KINDS.has(step.kind);
  const detail = prose
    ? (step.text.split('\n')[0] ?? '')
    : withoutToolName(step);
  const keyword = verbFor(step);

  return {
    keyword,
    detail,
    label: t('inbox.journalStep.withDetail', { verb: keyword, detail }).trim(),
    body: bodyOf(step, detail),
    prose,
    terminal: step.kind === 'hook' || step.tool === 'execute',
  };
};

const UNNAMED = new Set(['Terminal']);

const HOOKS: ReadonlyMap<string, { name: string; doing: string }> = new Map([
  [
    'restore',
    {
      name: t('inbox.journalStep.restoreTheWorkspace'),
      doing: t('inbox.journalStep.restoringTheWorkspace'),
    },
  ],
  [
    'prepare',
    {
      name: t('inbox.journalStep.prepareTheWorkspace'),
      doing: t('inbox.journalStep.preparingTheWorkspace'),
    },
  ],
  [
    'setup',
    {
      name: t('inbox.journalStep.runSetup'),
      doing: t('inbox.journalStep.runningSetup'),
    },
  ],
  [
    'archive',
    {
      name: t('inbox.journalStep.saveTheWorkspace'),
      doing: t('inbox.journalStep.savingTheWorkspace'),
    },
  ],
]);

export const hookNameOf = (hook: string): string | null =>
  HOOKS.get(hook)?.name ?? null;

export const doingOf = (step: JournalStep): string => {
  if (step.kind === 'thought') {
    return t('inbox.journalStep.thinking');
  }
  const hook = step.kind === 'hook' ? HOOKS.get(step.text)?.doing : undefined;
  if (nonEmpty(hook)) {
    return hook;
  }
  const verb =
    KIND_DOING.get(step.kind) ??
    TOOL_DOING.get(step.tool) ??
    t('inbox.journalStep.using');
  const detail = shownStep(step).detail.split('\n')[0]?.trim() ?? '';
  if (!detail || UNNAMED.has(detail)) {
    return step.tool === 'execute'
      ? t('inbox.journalStep.runningACommand')
      : verb;
  }

  return t('inbox.journalStep.withDetail', { verb, detail });
};

export const stillRunning = (step: JournalStep, live: boolean): boolean =>
  live && (step.status === 'running' || step.status === 'pending');

export type StepStretch =
  | {
      readonly kind: 'said';
      readonly at: number;
      readonly step: JournalStep;
    }
  | {
      readonly kind: 'worked';
      readonly at: number;
      readonly steps: readonly [JournalStep, ...JournalStep[]];
    };

export const stretchesOf = (steps: readonly JournalStep[]): StepStretch[] => {
  const cut: StepStretch[] = [];

  steps.forEach((step, at) => {
    const last = cut.at(-1);

    if (step.kind === 'message') {
      cut.push({ kind: 'said', at, step });
    } else if (last?.kind === 'worked') {
      cut[cut.length - 1] = { ...last, steps: [...last.steps, step] };
    } else {
      cut.push({ kind: 'worked', at, steps: [step] });
    }
  });

  return cut;
};
