import type { Block } from '@replays/domain/value-objects/block-shape';

// A skill or tool its pattern proved no run used: its fix may remove it.
export interface UnusedPart {
  readonly part: 'skill' | 'tool';
  readonly name: string;
}

export const provedUnused = (
  unused: readonly UnusedPart[],
  part: string,
  name: string | null,
): boolean =>
  name !== null &&
  unused.some((each) => each.part === part && each.name === name);

// The names a station block lists in a field such as tools or skills.
export const keysOf = (raw: unknown): readonly string[] =>
  Array.isArray(raw)
    ? raw.flatMap((each: unknown) => {
        if (typeof each === 'string') {
          return [each];
        }
        if (typeof each === 'object' && each !== null && 'key' in each) {
          return typeof each.key === 'string' ? [each.key] : [];
        }

        return [];
      })
    : [];

const FIELD_OF = { tool: 'tools', skill: 'skills' } as const;

// The parts a pattern proved unused that the station's config still has: once none is left, a change already removed them, and a search would have nothing to remove (R11-P1-73).
export const stillConfigured = (
  unused: readonly UnusedPart[],
  config: Block,
): UnusedPart[] =>
  unused.filter((each) =>
    keysOf(config[FIELD_OF[each.part]]).includes(each.name),
  );
