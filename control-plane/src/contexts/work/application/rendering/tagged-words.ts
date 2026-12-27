import { startOf } from '@shared-kernel/domain/cut';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const LONGEST_SURROUNDINGS = 12_000;

const ALSO_TAGGED = 'Also tagged here: ';

const FROM_OUTSIDE = 'What is written there, from outside Spotlight:';

const SAID_BEFORE = 'What was said in this thread before:';

const quoted = (text: string): string =>
  text
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');

const cut = (text: string): string =>
  text.length > LONGEST_SURROUNDINGS
    ? `${startOf(text, LONGEST_SURROUNDINGS - 1)}…`
    : text;

// The latest of a thread says most, so its start goes first.
const cutStart = (text: string): string =>
  text.length > LONGEST_SURROUNDINGS
    ? `…${text.slice(1 - LONGEST_SURROUNDINGS)}`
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
    `${ALSO_TAGGED}${others.join(', ')}.`,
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
    // What Spotlight knows was said there to its other agents.
    readonly earlier: string | null;
  }): string {
    const { said, agent, tagged, surroundings, earlier } = input;

    return [
      said,
      alsoTagged(agent, tagged),
      nonEmpty(surroundings)
        ? `${FROM_OUTSIDE}\n\n${quoted(cut(surroundings.trim()))}`
        : null,
      nonEmpty(earlier)
        ? `${SAID_BEFORE}\n\n${quoted(cutStart(earlier))}`
        : null,
    ]
      .filter(Boolean)
      .join('\n\n');
  },

  /** What the person wrote, without what `read` added to it. */
  spokenIn(body: string): string {
    const added = [ALSO_TAGGED, FROM_OUTSIDE, SAID_BEFORE]
      .map((each) => body.indexOf(`\n\n${each}`))
      .filter((at) => at >= 0);

    return added.length === 0 ? body : body.slice(0, Math.min(...added));
  },
};
