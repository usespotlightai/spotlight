import { withoutHidden } from '@shared-kernel/domain/services/shown-text';
import { spokenIn } from '@shared-kernel/domain/services/spoken-text';

const ALWAYS = 'spotlight';

const escaped = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

// The longer name first, since one can start with the other.
const namesOf = (slug: string | null): string =>
  [...new Set([ALWAYS, slug?.trim().toLowerCase() ?? ''])]
    .filter((each) => each !== '')
    .sort((one, other) => other.length - one.length)
    .map(escaped)
    .join('|');

/** How people name Spotlight in a comment: by @spotlight, or by its GitHub App, as in @spotlight-acme. */
export const AppMention = {
  isIn(text: string, slug: string | null): boolean {
    return new RegExp(
      String.raw`(?:^|[^\w@/])@(?:${namesOf(slug)})(?![\w-])`,
      'i',
    ).test(spokenIn(withoutHidden(text)));
  },

  withoutLeading(text: string, slug: string | null): string {
    return text
      .trim()
      .replace(
        new RegExp(
          String.raw`^@(?:${namesOf(slug)})(?:\[bot\])?(?![\w-])[\s,:]*`,
          'i',
        ),
        '',
      );
  },
};
