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
  const rest = name.startsWith(PREFIX) ? name.slice(PREFIX.length) : '';

  if (rest.trim() === '') {
    return null;
  }

  const id = PatternId.of(rest);

  return searchAskNameOf(id) === name ? id : null;
};
