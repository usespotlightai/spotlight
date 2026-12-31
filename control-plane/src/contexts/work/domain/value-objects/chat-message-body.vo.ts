import { startOf } from '@shared-kernel/domain/cut';
import { EmptyChatMessageError } from '@work/domain/exceptions/empty-chat-message.error';
import { InvalidChatMessageError } from '@work/domain/exceptions/invalid-chat-message.error';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { TargetStation } from '@work/domain/value-objects/target-station.vo';
import { TraceReference } from '@work/domain/value-objects/trace-reference.vo';

const GAP = '\n\n';

const QUOTE = '>';

export class ChatMessageBody {
  static readonly MAX_LENGTH = 20_000;

  private constructor(
    // What its writer said.
    readonly words: string,
    // What Spotlight tells the agent under it. People do not see it.
    readonly notice: string | null = null,
  ) {}

  // All that the agent reads.
  get value(): string {
    return this.notice === null
      ? this.words
      : `${this.words}${GAP}${this.notice}`;
  }

  // Text of others as a notice shows it, so that the agent and quotesOthers tell it from the rest.
  static quoted(text: string): string {
    return text
      .split('\n')
      .map((line) => `${QUOTE} ${line}`.trimEnd())
      .join('\n');
  }

  // Spotlight put words under it that its writer did not say, and that can come from outside the team.
  get quotesOthers(): boolean {
    return (
      this.notice?.split('\n').some((line) => line.startsWith(QUOTE)) ?? false
    );
  }

  // How long a notice under it can be.
  get room(): number {
    return ChatMessageBody.MAX_LENGTH - this.words.length - GAP.length;
  }

  static of(raw: string): ChatMessageBody {
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
      throw new EmptyChatMessageError();
    }
    if (trimmed.length > ChatMessageBody.MAX_LENGTH) {
      throw new InvalidChatMessageError(
        `must be at most ${ChatMessageBody.MAX_LENGTH} characters`,
      );
    }

    return new ChatMessageBody(trimmed);
  }

  static cut(raw: string): ChatMessageBody {
    const trimmed = raw.trim();

    return ChatMessageBody.of(
      trimmed.length > ChatMessageBody.MAX_LENGTH
        ? `${startOf(trimmed, ChatMessageBody.MAX_LENGTH - 1)}…`
        : trimmed,
    );
  }

  static fromInput(
    raw: string,
    attachments: readonly Attachment[] = [],
    traces: readonly TraceReference[] = [],
    targetStation: TargetStation | null = null,
  ): ChatMessageBody {
    const names = attachments.map((each) => each.name).join(', ');
    const shared = TraceReference.distinct(traces);
    const traced = shared.map((each) => each.title.value).join(', ');

    return ChatMessageBody.of(
      raw.trim() ||
        [
          targetStation
            ? `Requested an improvement to ${targetStation.stationName.value} on ${targetStation.lineName.value}.`
            : '',
          names ? `Attached ${names}.` : '',
          traced
            ? `Shared the trace${shared.length > 1 ? 's' : ''} of ${traced}.`
            : '',
        ]
          .filter(Boolean)
          .join(' '),
    );
  }

  withNotice(raw: string): ChatMessageBody {
    const notice = raw.trim();

    if (notice.length === 0) {
      throw new InvalidChatMessageError('cannot have a notice that is empty');
    }
    if (notice.length > this.room) {
      throw new InvalidChatMessageError(
        `must be at most ${ChatMessageBody.MAX_LENGTH} characters with its notice`,
      );
    }

    return new ChatMessageBody(this.words, notice);
  }

  equals(other: ChatMessageBody): boolean {
    return this.words === other.words && this.notice === other.notice;
  }
}
