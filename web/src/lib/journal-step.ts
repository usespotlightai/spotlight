import { t } from '@/lib/i18n';
import type { JournalStep } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';

const TOOL_VERBS = new Map<string | null, string>([
  ['read', t('inbox.journalStep.done.read')],
  ['edit', t('inbox.journalStep.done.edit')],
  ['write', t('inbox.journalStep.done.write')],
  ['create', t('inbox.journalStep.done.create')],
  ['execute', t('inbox.journalStep.done.execute')],
  ['search', t('inbox.journalStep.done.search')],
  ['grep', t('inbox.journalStep.done.grep')],
  ['web', t('inbox.journalStep.done.fetch')],
  ['fetch', t('inbox.journalStep.done.fetch')],
  ['mcp', t('inbox.journalStep.done.mcp')],
]);

const KIND_VERBS = new Map<JournalStep['kind'], string>([
  ['thought', t('inbox.journalStep.done.thought')],
  ['planned', t('inbox.journalStep.done.planned')],
  ['hook', t('inbox.journalStep.done.execute')],
  ['subagent', t('inbox.journalStep.done.subagent')],
  ['waited', t('inbox.journalStep.done.waited')],
  ['lost', t('inbox.journalStep.done.lost')],
  ['reminded', t('inbox.journalStep.done.reminded')],
  ['turn', t('inbox.journalStep.done.turn')],
]);

const PROSE_KINDS = new Set<JournalStep['kind']>([
  'thought',
  'planned',
  'subagent',
  'reminded',
]);

const TOOL_DOING = new Map<string | null, string>([
  ['read', t('inbox.journalStep.doing.read')],
  ['edit', t('inbox.journalStep.doing.edit')],
  ['write', t('inbox.journalStep.doing.write')],
  ['create', t('inbox.journalStep.doing.create')],
  ['execute', t('inbox.journalStep.doing.execute')],
  ['search', t('inbox.journalStep.doing.search')],
  ['grep', t('inbox.journalStep.doing.search')],
  ['web', t('inbox.journalStep.doing.fetch')],
  ['fetch', t('inbox.journalStep.doing.fetch')],
  ['mcp', t('inbox.journalStep.doing.mcp')],
]);

const KIND_DOING = new Map<JournalStep['kind'], string>([
  ['planned', t('inbox.journalStep.doing.planned')],
  ['hook', t('inbox.journalStep.doing.execute')],
  ['subagent', t('inbox.journalStep.doing.subagent')],
  ['waited', t('inbox.journalStep.doing.waited')],
  ['reminded', t('inbox.journalStep.doing.reminded')],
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
  t('inbox.journalStep.done.fallback');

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
      name: t('inbox.journalStep.phase.restore'),
      doing: t('inbox.journalStep.phaseDoing.restore'),
    },
  ],
  [
    'prepare',
    {
      name: t('inbox.journalStep.phase.prepare'),
      doing: t('inbox.journalStep.phaseDoing.prepare'),
    },
  ],
  [
    'setup',
    {
      name: t('inbox.journalStep.phase.setup'),
      doing: t('inbox.journalStep.phaseDoing.setup'),
    },
  ],
  [
    'archive',
    {
      name: t('inbox.journalStep.phase.archive'),
      doing: t('inbox.journalStep.phaseDoing.archive'),
    },
  ],
]);

export const hookNameOf = (hook: string): string | null =>
  HOOKS.get(hook)?.name ?? null;

export const doingOf = (step: JournalStep): string => {
  if (step.kind === 'thought') {
    return t('inbox.journalStep.doing.thought');
  }
  const hook = step.kind === 'hook' ? HOOKS.get(step.text)?.doing : undefined;
  if (nonEmpty(hook)) {
    return hook;
  }
  const verb =
    KIND_DOING.get(step.kind) ??
    TOOL_DOING.get(step.tool) ??
    t('inbox.journalStep.doing.fallback');
  const detail = shownStep(step).detail.split('\n')[0]?.trim() ?? '';
  if (!detail || UNNAMED.has(detail)) {
    return step.tool === 'execute'
      ? t('inbox.journalStep.doing.unnamedCommand')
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
