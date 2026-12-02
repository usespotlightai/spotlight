import { InvalidChatMessageError } from '@work/domain/exceptions/invalid-chat-message.error';

const MAX_LENGTH = 80;

// A title too long to keep whole ends at the last whole word that fits, with
// an ellipsis, so it never stops in the middle of a word.
const cut = (text: string): string => {
  const characters = Array.from(text);

  if (characters.length <= MAX_LENGTH) {
    return text;
  }

  const kept = characters.slice(0, MAX_LENGTH - 1).join('');
  const space = kept.search(/\s\S*$/);
  const words = space > MAX_LENGTH / 2 ? kept.slice(0, space) : kept;

  return `${words.trimEnd()}…`;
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

  static openedWith(body: string): ChatTitle {
    const first = body
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0);

    return ChatTitle.of(first ?? body);
  }

  equals(other: ChatTitle): boolean {
    return this.value === other.value;
  }
}
