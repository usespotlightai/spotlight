import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';

export const MEMORY_FOLDER = '.spotlight/memory';

const MARKDOWN = '.md';

export const laysOutFolder = (counted: {
  readonly applying: number;
  readonly briefed: number;
  readonly elsewhere: number;
}): boolean =>
  counted.applying > 0 || counted.briefed > 0 || counted.elsewhere > 0;

export const fileOf = (memory: StandingMemory): string =>
  `${MEMORY_FOLDER}/${memory.key.value}${MARKDOWN}`;

/** The keys of the memory files a run's steps referenced, by their paths in its memory folder. */
export const keysRead = (referenced: readonly string[]): MemoryKey[] => {
  const keys = new Map<string, MemoryKey>();

  for (const each of referenced) {
    const at = each.indexOf(`${MEMORY_FOLDER}/`);

    if (at < 0) {
      continue;
    }

    const within = each.slice(at + MEMORY_FOLDER.length + 1);
    const end = within.indexOf(MARKDOWN);
    const raw = end < 0 ? '' : within.slice(0, end);

    if (MemoryKey.isKey(raw)) {
      const key = MemoryKey.parse(raw);
      keys.set(key.value, key);
    }
  }

  return [...keys.values()];
};
