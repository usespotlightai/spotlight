import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { ChannelReplies } from '@work/application/rendering/channel-replies';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatReply } from '@work/domain/value-objects/chat-reply.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';

/** Takes what somebody writes in another service into the chat that is there. */
export class ContinueChat {
  constructor(
    private readonly chats: ChatRepository,
    private readonly dispatch: ChatDispatching,
    private readonly clock: ClockPort,
  ) {}

  // What to answer when it cannot do what they say. Null when it did.
  async heard(
    chat: Chat,
    speaker: UserId,
    words: { readonly said: string; readonly body: string },
    attachments: readonly Attachment[],
  ): Promise<string | null> {
    const reply = ChatReply.read(words.said);

    if (reply.decision) {
      const pick = reply.pick(chat.proposals);

      if (pick.kind === 'none-open') {
        return ChannelReplies.noneOpen;
      }

      if (pick.kind === 'unnamed') {
        return ChannelReplies.unnamed(pick.open);
      }

      if (pick.kind === 'no-such') {
        return ChannelReplies.noSuch(pick.number);
      }

      const now = this.clock.now();
      const position = MessagePosition.of(pick.proposal.position.value);

      await this.chats.save(
        reply.decision === 'accept'
          ? chat.accept(position, speaker, now)
          : chat.dismiss(position, speaker, now),
      );

      return null;
    }

    const withMessage = chat.addMessage({
      by: speaker,
      body: ChatMessageBody.fromInput(words.body, attachments),
      attachments,
      at: this.clock.now(),
    });

    await this.chats.save(
      withMessage.wantsFollowUp
        ? await this.dispatch.takenUp(withMessage)
        : withMessage,
    );

    return null;
  }
}
