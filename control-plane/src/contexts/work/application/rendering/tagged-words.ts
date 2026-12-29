import { startOf } from '@shared-kernel/domain/cut';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';

const LONGEST_ADDED = 12_000;

// Less than this says nothing.
const SHORTEST_ADDED = 200;

const GAP = '\n\n';

const ALSO_TAGGED = 'Also tagged here: ';

const FROM_OUTSIDE = 'What is written there, from outside Spotlight:';

const MISSED = 'What you missed in this thread:';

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
  room: number,
): string | null => {
  const others = tagged.filter((each) => each !== agent);
  const first = firstOf(tagged);

  if (first === undefined || others.length === 0) {
    return null;
  }

  const words = [
    `${ALSO_TAGGED}${others.join(', ')}.`,
    first === agent
      ? 'If this is one piece of work, you do it.'
      : `If this is one piece of work, ${first} does it, and you only add what is missing.`,
  ].join(' ');

  return words.length <= room ? words : null;
};

// The room that a part takes from those after it.
const takenBy = (part: string | null): number =>
  part === null ? 0 : part.length + GAP.length;

/** What an agent reads when somebody tags it in another service. */
export const TaggedWords = {
  read(input: {
    readonly said: ChatMessageBody;
    readonly agent: string;
    // Every agent of the message, in the order of their tags.
    readonly tagged: readonly string[];
    readonly surroundings: string | null;
    // What Spotlight knows was said there to its other agents.
    readonly earlier: string | null;
  }): ChatMessageBody {
    const { said, agent, tagged, surroundings, earlier } = input;

    const others = alsoTagged(agent, tagged, said.room);
    const outside = added(
      FROM_OUTSIDE,
      surroundings,
      said.room - takenBy(others),
      'start',
    );
    const before = added(
      MISSED,
      earlier,
      said.room - takenBy(others) - takenBy(outside),
      // The latest of a thread says most.
      'end',
    );
    const notice = [others, outside, before].filter(nonEmpty).join(GAP);

    return nonEmpty(notice) ? said.withNotice(notice) : said;
  },
};
