import { startOf } from '@shared-kernel/domain/cut';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const LONGEST_SURROUNDINGS = 12_000;

const quoted = (text: string): string =>
  text
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');

const cut = (text: string): string =>
  text.length > LONGEST_SURROUNDINGS
    ? `${startOf(text, LONGEST_SURROUNDINGS - 1)}…`
    : text;

const alsoTagged = (
  agent: string,
  tagged: readonly string[],
): string | null => {
  const others = tagged.filter((each) => each !== agent);
  const first = firstOf(tagged);

  if (first === undefined || others.length === 0) {
    return null;
  }

  return [
    `Also tagged here: ${others.join(', ')}.`,
    first === agent
      ? 'If this is one piece of work, you do it.'
      : `If this is one piece of work, ${first} does it, and you only add what is missing.`,
  ].join(' ');
};

/** What an agent reads when somebody tags it in another service. */
export const TaggedWords = {
  read(input: {
    readonly said: string;
    readonly agent: string;
    // Every agent of the message, in the order of their tags.
    readonly tagged: readonly string[];
    readonly surroundings: string | null;
  }): string {
    const { said, agent, tagged, surroundings } = input;

    return [
      said,
      alsoTagged(agent, tagged),
      nonEmpty(surroundings)
        ? `What is written there, from outside Spotlight:\n\n${quoted(cut(surroundings.trim()))}`
        : null,
    ]
      .filter(Boolean)
      .join('\n\n');
  },
};
