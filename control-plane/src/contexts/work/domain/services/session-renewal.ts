import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { ChatMessage } from '@work/domain/entities/chat-message.entity';
import type { RenewalReason } from '@work/domain/value-objects/chat-renewal.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import type { SessionSize } from '@work/domain/value-objects/session-size.vo';

// A cached copy of the session is still cheap to read before this, on a cache of one hour.
export const QUIET_AFTER_MS = 55 * 60 * 1000;

const KEPT_MESSAGES = 10;

const KEPT_CHARACTERS = 12_000;

// A new session without a summary reads this much of the chat again.
const REREAD_CHARACTERS = 60_000;

// When the session of a chat with a named agent is replaced, and what the next one still sees word for word.
export const SessionRenewal = {
  reasonFor(input: {
    readonly size: SessionSize | null;
    readonly lastRunEndedAt: Date | null;
    readonly harness: HarnessId | null;
    readonly next: HarnessId;
    readonly now: Date;
  }): RenewalReason | null {
    if (input.harness && !input.harness.equals(input.next)) {
      return 'harness';
    }

    if (input.size?.nearlyFull) {
      return 'size';
    }

    const quiet =
      input.lastRunEndedAt !== null &&
      input.now.getTime() - input.lastRunEndedAt.getTime() >= QUIET_AFTER_MS;

    return input.size?.large && quiet ? 'quiet' : null;
  },

  // The latest messages, as many as fit. What still waits for an answer always goes along.
  reread(messages: readonly ChatMessage[]): readonly ChatMessage[] {
    const taken = new Set<ChatMessage>();
    let characters = 0;

    for (const message of [...messages].reverse()) {
      characters += message.body.value.length;

      if (message.unacknowledged || characters <= REREAD_CHARACTERS) {
        taken.add(message);
      }
    }

    return taken.size === messages.length
      ? messages
      : messages.filter((message) => taken.has(message));
  },

  // The latest messages of people.
  kept(messages: readonly ChatMessage[]): readonly MessagePosition[] {
    const kept: MessagePosition[] = [];
    let characters = 0;

    for (const message of [...messages].reverse()) {
      if (message.kind !== 'message') {
        continue;
      }

      characters += message.body.value.length;

      if (kept.length === KEPT_MESSAGES || characters > KEPT_CHARACTERS) {
        break;
      }

      kept.unshift(message.position);
    }

    return kept;
  },
};
