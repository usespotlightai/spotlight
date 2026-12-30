import { AgentText } from '@/components/features/agent/AgentText';
import { ChatChecks } from '@/components/features/agent/ChatChecks';
import { ChatRenewed } from '@/components/features/agent/ChatRenewed';
import { ChatRunFailed } from '@/components/features/agent/ChatRunFailed';
import { ChatSkippedLooks } from '@/components/features/agent/ChatSkippedLooks';
import { ChatTaskEnding } from '@/components/features/agent/ChatTaskEnding';
import { ChatWoke } from '@/components/features/agent/ChatWoke';
import {
  StepsWork,
  StepsWorkPending,
} from '@/components/features/inbox/conversation/StepsWork';
import { Dockable } from '@/components/shared/decision-tray/Dockable';
import type { useChatDecisions } from '@/hooks/useChatDecisions';
import type { Chat, ChatMoment } from '@/lib/chat';

type ChatMomentItemProps = {
  slug: string;
  teamId: string;
  chat: Chat;
  moment: ChatMoment;
  // Whether it is what the agent does right now.
  live: boolean;
  cardOf: ReturnType<typeof useChatDecisions>['cardOf'];
};

/** One thing that happened in a chat after what a person wrote. */
export function ChatMomentItem({
  slug,
  teamId,
  chat,
  moment,
  live,
  cardOf,
}: ChatMomentItemProps) {
  switch (moment.kind) {
    // What a person wrote stands above what followed.
    case 'message':
      return null;
    case 'proposed':
    case 'opened':
    case 'asked':
      return <Dockable id={moment.key}>{cardOf(moment)}</Dockable>;
    case 'answered':
      return <AgentText text={moment.text} />;
    case 'failed':
      return <ChatRunFailed reason={moment.reason} />;
    case 'task-ended':
      return (
        <ChatTaskEnding slug={slug} teamId={teamId} ending={moment.ending} />
      );
    case 'pending':
      return <StepsWorkPending count={moment.count} />;
    case 'worked':
      return <StepsWork steps={moment.steps} live={live} />;
    case 'woke':
      return (
        <ChatWoke
          subject={moment.subject}
          count={moment.count}
          tookTooLong={moment.tookTooLong}
        />
      );
    case 'checked':
      return (
        <ChatChecks teamId={teamId} chatId={chat.id} checks={moment.checks} />
      );
    case 'look-skipped':
      return (
        <ChatSkippedLooks slug={slug} teamId={teamId} look={moment.look} />
      );
    case 'renewed':
      return <ChatRenewed slug={slug} chat={chat} renewal={moment.renewal} />;
  }
}
