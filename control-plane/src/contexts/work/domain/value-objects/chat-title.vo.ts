import { InvalidChatMessageError } from '@work/domain/exceptions/invalid-chat-message.error';

const MAX_LENGTH = 80;

const SHORTEST_WORD_CUT = MAX_LENGTH / 2;
const TRAILING_PUNCTUATION = /[\s,;:.\-–—]+$/u;

// A message is Markdown, and a title is plain text. Two underscores stay, as names in code have them.
const plain = (line: string): string =>
  line
    .replace(/^(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, '')
    .replace(/!\[([^\]]*)\]\([^)\s]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1')
    .replace(/\*\*|`/g, '')
    .trim();

const cut = (text: string): string => {
  const characters = Array.from(text);

  if (characters.length <= MAX_LENGTH) {
    return text;
  }

  const kept = characters.slice(0, MAX_LENGTH - 1).join('');
  const space = kept.search(/\s\S*$/);
  const words = space > SHORTEST_WORD_CUT ? kept.slice(0, space) : kept;

  return `${words.replace(TRAILING_PUNCTUATION, '') || words}…`;
};

export class ChatTitle {
  private constructor(readonly value: string) {}

  static of(raw: string): ChatTitle {
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
      throw new InvalidChatMessageError('must not be empty');
    }

    return new ChatTitle(cut(trimmed));
  }

  /** The first line that says something, as plain text. */
  static fromMarkdown(text: string): ChatTitle {
    const first = text
      .split('\n')
      .map(plain)
      .find((line) => line.length > 0);

    return ChatTitle.of(first ?? text);
  }

  equals(other: ChatTitle): boolean {
    return this.value === other.value;
  }
}
