import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import type { Lifecycle } from '@shared-kernel/domain/lifecycle';

import { SOURCE_ROOT } from './source-index';

const LIFECYCLE_MAP = join(SOURCE_ROOT, '..', 'LIFECYCLES.md');

const CONTEXTS = join(SOURCE_ROOT, 'contexts');

export interface FoundLifecycle {
  readonly context: string;
  readonly file: string;
  readonly exported: string;
  readonly lifecycle: Lifecycle<string, string>;
}

const isLifecycle = (value: unknown): value is Lifecycle<string, string> =>
  typeof value === 'object' &&
  value !== null &&
  'transitions' in value &&
  'states' in value &&
  'next' in value;

export const lifecycleFiles = (): readonly string[] =>
  readdirSync(CONTEXTS)
    .sort()
    .flatMap((context) => {
      const folder = join(CONTEXTS, context, 'domain', 'lifecycles');

      try {
        return readdirSync(folder)
          .filter((file) => file.endsWith('.lifecycle.ts'))
          .sort()
          .map((file) => join(folder, file));
      } catch {
        return [];
      }
    });

export const misplacedLifecycleFiles = (): readonly string[] => {
  const walk = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name);

      return entry.isDirectory()
        ? walk(path)
        : entry.name.endsWith('.lifecycle.ts') &&
            !/\/contexts\/[^/]+\/domain\/lifecycles\/[^/]+$/.test(path)
          ? [relative(SOURCE_ROOT, path)]
          : [];
    });

  return walk(SOURCE_ROOT);
};

export const foundLifecycles = async (): Promise<readonly FoundLifecycle[]> => {
  const found: FoundLifecycle[] = [];

  for (const file of lifecycleFiles()) {
    const module: unknown = await import(file);

    if (typeof module !== 'object' || module === null) {
      continue;
    }

    const context = relative(CONTEXTS, file).split('/')[0] ?? '';

    for (const [exported, value] of Object.entries(module)) {
      if (isLifecycle(value)) {
        found.push({
          context,
          file: relative(join(SOURCE_ROOT, '..'), file),
          exported,
          lifecycle: value,
        });
      }
    }
  }

  return found;
};

const stateId = (state: string): string => state.replace(/[^A-Za-z0-9]/g, '_');

const diagramOf = (lifecycle: Lifecycle<string, string>): string => {
  const lines = ['stateDiagram-v2'];

  for (const state of lifecycle.states) {
    if (stateId(state) !== state) {
      lines.push(`  state "${state}" as ${stateId(state)}`);
    }
  }

  for (const state of lifecycle.initial) {
    lines.push(`  [*] --> ${stateId(state)}`);
  }

  for (const [event, transition] of Object.entries(lifecycle.transitions)) {
    for (const from of transition.from) {
      lines.push(`  ${stateId(from)} --> ${stateId(transition.to)}: ${event}`);
    }
  }

  for (const state of lifecycle.terminal) {
    lines.push(`  ${stateId(state)} --> [*]`);
  }

  return lines.join('\n');
};

export const lifecycleMap = (found: readonly FoundLifecycle[]): string =>
  [
    '# Lifecycles',
    '',
    'Generated from every `src/contexts/*/domain/lifecycles/*.lifecycle.ts`. Do not edit by hand. To write it again: `SPOTLIGHT_WRITE_LIFECYCLES=1 npx vitest run --project unit test/architecture/lifecycles.spec.ts`',
    '',
    ...found.flatMap(({ context, file, exported, lifecycle }) => [
      `## ${context}: ${lifecycle.name}`,
      '',
      `\`${exported}\` in \`${file}\`. Terminal: ${lifecycle.terminal.length > 0 ? lifecycle.terminal.map((state) => `\`${state}\``).join(', ') : 'none'}.`,
      '',
      '```mermaid',
      diagramOf(lifecycle),
      '```',
      '',
    ]),
  ].join('\n');

export const writtenLifecycleMap = (): string => {
  try {
    return readFileSync(LIFECYCLE_MAP, 'utf8');
  } catch {
    return '';
  }
};

export const writeLifecycleMap = (map: string): void => {
  writeFileSync(LIFECYCLE_MAP, map);
};
