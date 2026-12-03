import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';

const PREFIX = 'pattern-';

const LONGEST = 63;

// The name a pattern asks a station search under, and the pattern a name was asked for.
export const searchAskNameOf = (patternId: PatternId): string =>
  `${PREFIX}${patternId.value}`
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .slice(0, LONGEST);

export const patternAskingAs = (name: string): PatternId | null => {
  if (!name.startsWith(PREFIX)) {
    return null;
  }

  const id = PatternId.of(name.slice(PREFIX.length));

  return searchAskNameOf(id) === name ? id : null;
};
