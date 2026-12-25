import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import type { TraceNode } from '@/lib/trace';

export interface Description {
  readonly title: string;
  readonly body: string;
  readonly prose: boolean;
  readonly command?: boolean;
}

const PROSE_TITLES: Record<string, string> = {
  message: t('common.detail.message'),
  thought: t('common.detail.reasoning'),
};

export const inputOf = (node: TraceNode): Description | null => {
  const step = node.step;

  if (!nonEmpty(step?.input)) {
    return null;
  }

  const command = step.kind === 'hook' || step.tool === 'execute';

  return {
    title: t('common.detail.input'),
    body: step.input,
    prose: false,
    command,
  };
};

export const answeredBy = (node: TraceNode): Description | null => {
  const step = node.step;

  if (!step) {
    return null;
  }

  const title = PROSE_TITLES[step.kind];

  if (title) {
    return step.text === node.name
      ? null
      : { title, body: step.text, prose: true };
  }

  const back = step.detail ?? step.output;

  return nonEmpty(back)
    ? { title: t('common.detail.output'), body: back, prose: false }
    : null;
};

export interface Field {
  readonly path: string;
  readonly value: string;
  readonly kind: 'string' | 'number' | 'boolean' | 'null';
}

type JsonLeaf = string | number | boolean | null;

const isJsonLeaf = (raw: unknown): raw is JsonLeaf =>
  raw === null ||
  typeof raw === 'string' ||
  typeof raw === 'number' ||
  typeof raw === 'boolean';

const leaf = (path: string, raw: JsonLeaf): Field => {
  if (raw === null) {
    return { path, value: 'null', kind: 'null' };
  }
  if (typeof raw === 'string') {
    return { path, value: `"${raw}"`, kind: 'string' };
  }
  if (typeof raw === 'boolean') {
    return { path, value: String(raw), kind: 'boolean' };
  }
  return { path, value: String(raw), kind: 'number' };
};

const walked = (raw: unknown, at: string): Field[] => {
  if (Array.isArray(raw)) {
    return raw.length === 0
      ? [leaf(at, '[]')]
      : raw.flatMap((each, i) => walked(each, `${at}[${i}]`));
  }

  if (raw !== null && typeof raw === 'object') {
    const entries = Object.entries(raw);

    return entries.length === 0
      ? [leaf(at, '{}')]
      : entries.flatMap(([key, value]) =>
          walked(value, at ? `${at}.${key}` : key),
        );
  }

  return isJsonLeaf(raw) ? [leaf(at, raw)] : [];
};

export const shaped = (body: string): Field[] | null => {
  let parsed: unknown;

  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }

  return parsed !== null && typeof parsed === 'object'
    ? walked(parsed, '')
    : null;
};

const LABELS: Record<string, string> = {
  message: t('common.detail.messages'),
  thought: t('common.detail.thoughts'),
  tool: t('common.detail.tools'),
  planned: t('common.detail.plans'),
  hook: t('common.detail.hooks'),
};

export interface Contents {
  readonly rows: number;
  readonly errors: number;
  readonly kinds: ReadonlyMap<string, number>;
}

export const contentsOf = (node: TraceNode): Contents => {
  const kinds = new Map<string, number>();
  let rows = 0;
  let errors = 0;

  const walk = (each: TraceNode) => {
    for (const child of each.children) {
      rows += 1;

      if (child.category === 'failed' && child.kind !== 'connection') {
        errors += 1;
      }

      const label = child.step
        ? (LABELS[child.step.kind] ?? t('common.detail.tools'))
        : child.span
          ? t('common.detail.reported')
          : null;

      if (nonEmpty(label)) {
        kinds.set(label, (kinds.get(label) ?? 0) + 1);
      }

      walk(child);
    }
  };

  walk(node);

  return { rows, errors, kinds };
};

const PROMOTED = new Set([
  'gen_ai.request.model',
  'llm.model_name',
  'gen_ai.usage.input_tokens',
  'gen_ai.usage.output_tokens',
  'gen_ai.usage.prompt_tokens',
  'gen_ai.usage.completion_tokens',
]);

type SpanAttribute = NonNullable<TraceNode['span']>['attributes'][number];

export const restOf = (node: TraceNode): SpanAttribute[] =>
  node.span?.attributes.filter((each) => !PROMOTED.has(each.name)) ?? [];

export const reported = (
  node: TraceNode,
  ...names: readonly string[]
): string | null => {
  const values = new Map(
    [...(node.span?.attributes ?? [])]
      .reverse()
      .map((each) => [each.name, each.value]),
  );

  for (const name of names) {
    const value = values.get(name);

    if (value !== undefined) {
      return value;
    }
  }

  return null;
};
