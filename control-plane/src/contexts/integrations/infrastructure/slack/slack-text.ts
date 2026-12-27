const TAG = /<([^<>|]+)(?:\|([^<>]*))?>/g;

const ESCAPED: Readonly<Record<string, string>> = {
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
};

/** The accounts that a message of Slack mentions, in its order. */
export const mentionedIn = (text: string): readonly string[] =>
  [...text.matchAll(/<@([A-Z0-9]+)(?:\|[^<>]*)?>/g)].map((each) => each[1]);

/** What a message of Slack says, with each account it mentions by its name. */
export const slackText = (
  text: string,
  names: ReadonlyMap<string, string>,
): string =>
  text
    .replaceAll(TAG, (written: string, to: string, label?: string) => {
      if (to.startsWith('@')) {
        const name = names.get(to.slice(1)) ?? label;

        return name === undefined ? written : `@${name}`;
      }

      if (to.startsWith('#')) {
        return label === undefined || label === '' ? written : `#${label}`;
      }

      if (to.startsWith('!')) {
        return label === undefined ? `@${to.slice(1)}` : label;
      }

      return label === undefined || label === '' ? to : `[${label}](${to})`;
    })
    .replaceAll(/&(?:lt|gt|amp);/g, (code) => ESCAPED[code] ?? code);
