import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { patternAbsorptionOf } from '@maintenance/domain/services/pattern-absorption';

// Fewer words than this say too little ("nit", "same here") to name one mistake by their words alone.
const MIN_TWIN_WORDS = 6;

export interface TwinFold {
  readonly key: string;
  readonly into: string;
}

// The words of a correction with case and punctuation left out, or null when too short to compare.
export const twinTextOf = (text: string | null): string | null => {
  if (text === null) {
    return null;
  }

  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((each) => each.length > 0);

  return words.length >= MIN_TWIN_WORDS ? words.join(' ') : null;
};

const firstSeen = (pattern: Pattern): number =>
  Math.min(...pattern.members.map((each) => each.at.getTime()));

const isOlder = (a: Pattern, b: Pattern): boolean => {
  const byTime = firstSeen(a) - firstSeen(b);

  return byTime < 0 || (byTime === 0 && a.key < b.key);
};

const onlyOneOf = (keys: ReadonlySet<string>, other: ReadonlySet<string>) => {
  const left = [...keys].filter((each) => !other.has(each));

  return left.length === 1 ? left[0] : null;
};

// Patterns of corrections that say the same thing in the same words, folded into one: the oldest, unless absorption keeps another.
// Two such corrections pair up only when each names exactly one pattern the other does not.
export const twinFoldsOf = (
  patterns: readonly Pattern[],
  texts: ReadonlyMap<string, string | null>,
): TwinFold[] => {
  const byKey = new Map(patterns.map((each) => [each.key, each]));
  const keysOf = new Map<string, Set<string>>();

  for (const pattern of patterns) {
    for (const member of pattern.members) {
      const id = member.correctionId.value;
      keysOf.set(id, (keysOf.get(id) ?? new Set()).add(pattern.key));
    }
  }

  const twins = new Map<string, string[]>();

  for (const id of keysOf.keys()) {
    const text = twinTextOf(texts.get(id) ?? null);

    if (text !== null) {
      twins.set(text, [...(twins.get(text) ?? []), id]);
    }
  }

  const rootOf = new Map<string, string>();
  const root = (key: string): string => {
    const parent = rootOf.get(key);

    return parent === undefined || parent === key ? key : root(parent);
  };

  for (const ids of twins.values()) {
    for (const [index, one] of ids.entries()) {
      for (const other of ids.slice(index + 1)) {
        const oneKeys = keysOf.get(one) ?? new Set<string>();
        const otherKeys = keysOf.get(other) ?? new Set<string>();
        const a = onlyOneOf(oneKeys, otherKeys);
        const b = onlyOneOf(otherKeys, oneKeys);
        const aPattern = a === null ? undefined : byKey.get(root(a));
        const bPattern = b === null ? undefined : byKey.get(root(b));

        if (!aPattern || !bPattern || aPattern === bPattern) {
          continue;
        }

        const [newer, older] = isOlder(aPattern, bPattern)
          ? [bPattern, aPattern]
          : [aPattern, bPattern];
        const absorption = patternAbsorptionOf(newer, older);

        if (absorption) {
          rootOf.set(absorption.absorbed.key, absorption.kept.key);
        }
      }
    }
  }

  return patterns.flatMap((each) => {
    const into = root(each.key);

    return into === each.key ? [] : [{ key: each.key, into }];
  });
};
