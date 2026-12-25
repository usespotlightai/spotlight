import type { TaskTraceResponseDto, TraceNodeResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { spentIn, spentOn } from '@/lib/inbox';
import { hookNameOf, shownStep } from '@/lib/journal-step';
import { nonEmpty } from '@/lib/non-empty';

export type Trace = TaskTraceResponseDto;

export type TraceNode = TraceNodeResponseDto;

export interface Row {
  readonly node: TraceNode;
  readonly depth: number;
  readonly children: number;
}

const at = (iso: string): number => {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
};

export const rowsOf = (
  roots: readonly TraceNode[],
  closed: ReadonlySet<string>,
  depth = 0,
): Row[] =>
  roots.flatMap((node) => {
    const row: Row = { node, depth, children: node.children.length };

    return closed.has(node.id)
      ? [row]
      : [row, ...rowsOf(node.children, closed, depth + 1)];
  });

export const laidOut = (
  node: TraceNode,
  trace: Trace,
): { left: number; width: number } => {
  const whole = Math.max(trace.ms, 1);
  const from = nonEmpty(trace.startedAt)
    ? at(trace.startedAt)
    : at(node.startedAt);

  return {
    left: ((at(node.startedAt) - from) / whole) * 100,
    width: (Math.max(node.ms, 0) / whole) * 100,
  };
};

// The spans a harness reports, by the last part of their name, as people say them.
const SPAN_NAMES: ReadonlyMap<string, string> = new Map([
  ['interaction', t('trace.trace.spanName.interaction')],
  ['llm_request', t('trace.trace.spanName.llmRequest')],
  ['tool', t('trace.trace.spanName.tool')],
  ['blocked_on_user', t('trace.trace.spanName.blockedOnUser')],
  ['execution', t('trace.trace.spanName.execution')],
]);

const spoken = (name: string): string => {
  const words = name.replaceAll('_', ' ').trim();

  return words.charAt(0).toUpperCase() + words.slice(1);
};

const stepLabelOf = (step: NonNullable<TraceNode['step']>): string | null => {
  if (step.kind === 'hook') {
    return hookNameOf(step.text);
  }

  return step.kind === 'tool' ? shownStep(step).label : null;
};

// What a row of the trace is called for people. The harness's own name stays in rawNameOf.
export const traceLabelOf = (node: TraceNode): string => {
  const named = node.step ? stepLabelOf(node.step) : null;

  if (nonEmpty(named)) {
    return named;
  }
  if (node.kind === 'span' && !node.step) {
    return SPAN_NAMES.get(node.name) ?? spoken(node.name);
  }

  return node.name;
};

// The name the harness or runner gave the row, where the label differs from it.
export const rawNameOf = (node: TraceNode): string | null => {
  const raw =
    node.span?.name ?? (node.step?.kind === 'hook' ? node.step.text : null);

  return nonEmpty(raw) && raw !== traceLabelOf(node) ? raw : null;
};

// What a run cost, as its row says it.
export const runCostOf = (spend: TraceNode['spend']): string | null => {
  if (spend === null) {
    return null;
  }
  if (!spend.known) {
    return t('trace.trace.costUnknown');
  }

  if (spend.totalCost === null) {
    return null;
  }

  return nonEmpty(spend.currency)
    ? spentIn(spend.totalCost, spend.currency)
    : spentOn(spend.totalCost);
};

const RUN = 'run:';

export const runIdOf = (node: TraceNode): string | null =>
  node.kind === 'run' && node.id.startsWith(RUN)
    ? node.id.slice(RUN.length)
    : null;

export const NAMES_PANE = {
  property: '--names-wanted',
  storageKey: 'spotlight.trace-names-width',
  min: 200,
  max: 640,
  initial: 320,
  label: t('trace.trace.resizeNames'),
  limit: (shown: HTMLElement): number => {
    const room = shown.parentElement?.clientWidth ?? 0;
    return room * (room >= 448 ? 0.5 : 0.4);
  },
};

export const TICKS = [0, 0.25, 0.5, 0.75, 1];
