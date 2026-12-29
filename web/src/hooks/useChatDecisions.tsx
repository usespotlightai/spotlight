import type { ReactNode } from 'react';

import { ChatApproval } from '@/components/features/agent/ChatApproval';
import { ChatProposal } from '@/components/features/agent/ChatProposal';
import { ChatPullRequest } from '@/components/features/agent/ChatPullRequest';
import { useDecisionTray } from '@/hooks/useDecisionTray';
import { useProposalWaits } from '@/hooks/useProposalWaits';
import { titleOf } from '@/lib/approval';
import {
  type Chat,
  type ChatMoment,
  type DecisionMoment,
  proposalsWaitedFor,
  replacementIn,
  stillOpen,
} from '@/lib/chat';
import type { DecisionTray, DockedDecision } from '@/lib/decision-tray';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { waitsForWords } from '@/lib/team-agent';

type ChatDecisions = {
  readonly tray: DecisionTray;
  readonly cardOf: (moment: DecisionMoment) => ReactNode;
};

/** The cards that a chat asks a person to decide on, and the tray with those still open. */
export function useChatDecisions(
  slug: string,
  teamId: string,
  // Absent for a thread that nobody replied in yet.
  chat: Chat | undefined,
  moments: readonly ChatMoment[],
): ChatDecisions {
  const waits = useProposalWaits(chat?.id ?? 'new');

  const cardOf = (moment: DecisionMoment): ReactNode => {
    if (!chat) {
      return null;
    }

    switch (moment.kind) {
      case 'proposed':
        return (
          <ChatProposal
            slug={slug}
            teamId={teamId}
            chatId={chat.id}
            position={moment.message.position}
            proposal={moment.proposal}
            blockerTitles={proposalsWaitedFor(chat.messages, moment.proposal)}
            replacement={replacementIn(chat.messages, moment.proposal)}
            attachments={moment.message.attachments}
            waits={waits}
          />
        );
      case 'opened':
        return (
          <ChatPullRequest
            slug={slug}
            teamId={teamId}
            chatId={chat.id}
            title={moment.message.body}
            pullRequest={moment.pullRequest}
          />
        );
      case 'asked':
        return (
          <ChatApproval
            teamId={teamId}
            chatId={chat.id}
            position={moment.message.position}
            approval={moment.approval}
          />
        );
    }
  };

  const waitsFor = ({ message }: DecisionMoment): string =>
    waitsForWords(message.waitsFor, chat?.scope === 'private');

  const tray = useDecisionTray(
    `chat-${chat?.id ?? 'new'}`,
    moments.flatMap((moment): DockedDecision[] => {
      if (moment.kind === 'proposed' && stillOpen(moment.proposal)) {
        return [
          {
            id: moment.key,
            kind: t('agent.chatThread.taskProposal'),
            label: moment.proposal.title,
            waitsFor: waitsFor(moment),
            groupId: 'tasks',
            group: t('agent.chatThread.tasksProposed'),
            content: cardOf(moment),
          },
        ];
      }

      if (moment.kind === 'opened' && moment.pullRequest.state === 'held') {
        return [
          {
            id: moment.key,
            kind: t('agent.chatThread.pullRequestOnHold'),
            label: moment.message.body,
            waitsFor: waitsFor(moment),
            groupId: 'pull-requests',
            group: t('agent.chatThread.pullRequestsOnHold'),
            content: cardOf(moment),
          },
        ];
      }

      if (moment.kind === 'asked' && moment.approval.status === 'pending') {
        return [
          {
            id: moment.key,
            kind: t('inbox.noteDecisions.approval'),
            label: nonEmpty(moment.approval.intent)
              ? titleOf(moment.approval)
              : moment.approval.name,
            waitsFor: waitsFor(moment),
            groupId: 'approvals',
            group: t('inbox.noteDecisions.approvals'),
            content: cardOf(moment),
          },
        ];
      }

      return [];
    }),
  );

  return { tray, cardOf };
}
