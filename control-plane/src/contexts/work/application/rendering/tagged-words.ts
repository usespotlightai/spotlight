import { startOf } from '@shared-kernel/domain/cut';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';

const LONGEST_ADDED = 12_000;

// Less than this says nothing.
const SHORTEST_ADDED = 200;

const GAP = '\n\n';

const ALSO_TAGGED = 'Also tagged here: ';

const ONE_PIECE = 'If this is one piece of work, ';

const FROM_OUTSIDE = 'What is written there, from outside Spotlight:';

const MISSED = 'What you missed in this thread:';

// As `read` writes them, so that a person's own words are never taken for them.
const ADDED = new RegExp(
  `\\n\\n(?:${ALSO_TAGGED}[^\\n]+\\. ${ONE_PIECE}|(?:${FROM_OUTSIDE}|${MISSED})\\n\\n> )`,
);

const quoted = (text: string): string =>
  text
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');

const endOf = (text: string, most: number): string =>
  text.slice(-most).replace(/^[\uDC00-\uDFFF]/u, '');

// Under its heading, as far as the room goes.
const added = (
  heading: string,
  text: string | null,
  room: number,
  keeps: 'start' | 'end',
): string | null => {
  const most = Math.min(LONGEST_ADDED, room - heading.length - 2);

  if (!nonEmpty(text) || most < SHORTEST_ADDED) {
    return null;
  }

  const lines = quoted(text.trim());

  if (lines.length <= most) {
    return `${heading}\n\n${lines}`;
  }

  return keeps === 'start'
    ? `${heading}\n\n${startOf(lines, most - 1)}…`
    : `${heading}\n\n> …${endOf(lines, most - 3)}`;
};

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
      ? `${ONE_PIECE}you do it.`
      : `${ONE_PIECE}${first} does it, and you only add what is missing.`,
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

    const words = [said, alsoTagged(agent, tagged)].filter(Boolean).join(GAP);
    const outside = added(
      FROM_OUTSIDE,
      surroundings,
      ChatMessageBody.MAX_LENGTH - words.length - GAP.length,
      'start',
    );
    const before = added(
      MISSED,
      earlier,
      ChatMessageBody.MAX_LENGTH -
        words.length -
        (outside === null ? 0 : outside.length + GAP.length) -
        GAP.length,
      // The latest of a thread says most.
      'end',
    );

    return [words, outside, before].filter(Boolean).join(GAP);
  },

  /** What the person wrote, without what `read` added to it. */
  spokenIn(body: string): string {
    const at = body.search(ADDED);

    return at < 0 ? body : body.slice(0, at);
  },
};
