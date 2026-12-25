import { LANGUAGE } from '@/lib/i18n';

// In American English a list has a comma before "and". Most of the app writes none.
const LISTS = new Intl.ListFormat(LANGUAGE === 'en' ? 'en-GB' : LANGUAGE, {
  type: 'conjunction',
});

const LISTS_WITH_COMMA = new Intl.ListFormat(LANGUAGE, { type: 'conjunction' });

export const listOf = (items: readonly string[]): string => LISTS.format(items);

export const listWithCommaOf = (items: readonly string[]): string =>
  LISTS_WITH_COMMA.format(items);

type Joiners = {
  readonly before: readonly string[];
  readonly after: string;
};

// The words before each item of a list, and after the last one, for items that are elements.
const joinersIn = (lists: Intl.ListFormat, count: number): Joiners => {
  const before: string[] = [];
  let words = '';

  for (const part of lists.formatToParts(
    Array.from({ length: count }, String),
  )) {
    if (part.type === 'element') {
      before.push(words);
      words = '';
    } else {
      words += part.value;
    }
  }

  return { before, after: words };
};

export const joinersOf = (count: number): Joiners => joinersIn(LISTS, count);

export const joinersWithCommaOf = (count: number): Joiners =>
  joinersIn(LISTS_WITH_COMMA, count);
