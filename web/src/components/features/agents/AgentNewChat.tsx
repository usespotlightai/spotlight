import { useState } from 'react';
import { type Location, useLocation, useNavigate } from 'react-router';

import { AgentHello } from '@/components/features/agents/AgentHello';
import { ChatInput } from '@/components/shared/chat-input/ChatInput';
import { ComposerFooter } from '@/components/shared/ComposerFooter';
import { THREAD_COLUMN } from '@/components/shared/thread-column';
import { useChatDraft } from '@/hooks/useChatDraft';
import { useStartAgentChat } from '@/hooks/useStartAgentChat';
import {
  promptHandedOver,
  targetStationHandedOver,
  tracesHandedOver,
} from '@/lib/chat';
import { prefillSignature } from '@/lib/chat-draft';
import { stationReference, traceReference } from '@/lib/chat-input';
import { t } from '@/lib/i18n';
import { agentChatPath, type TeamAgent } from '@/lib/team-agent';
import { cn } from '@/lib/utils';

type AgentNewChatProps = { slug: string; teamId: string; agent: TeamAgent };

/** A private chat that starts with its first message. Another page can hand over what it is about. */
export function AgentNewChat({ slug, teamId, agent }: AgentNewChatProps) {
  const navigate = useNavigate();
  const location: Location<unknown> = useLocation();
  const { state } = location;
  const { pending, locked, start } = useStartAgentChat(
    slug,
    teamId,
    agent.id,
    agent.name,
  );
  const [handed] = useState(() => {
    const station = targetStationHandedOver(state);

    return {
      text: promptHandedOver(state),
      references: [
        ...(station ? [stationReference(station)] : []),
        ...tracesHandedOver(state).map(traceReference),
      ],
    };
  });
  const draft = useChatDraft(
    slug,
    `agent:${agent.id}:new`,
    prefillSignature(handed),
  );
  const message = t('agents.agentPage.privatePlaceholder', {
    name: agent.name,
  });

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div
        className={cn(THREAD_COLUMN, 'flex flex-1 flex-col overflow-y-auto')}
      >
        <AgentHello slug={slug} agent={agent} />
      </div>

      <ComposerFooter>
        <ChatInput
          slug={slug}
          label={message}
          placeholder={message}
          pending={pending}
          locked={locked}
          draft={draft}
          initialReferences={handed.references}
          initialText={handed.text ?? undefined}
          settings={null}
          onSend={(sent, restore) =>
            start(sent, {
              onSuccess: (chat) =>
                void navigate(agentChatPath(slug, teamId, agent.id, chat.id), {
                  replace: true,
                }),
              onError: restore,
            })
          }
        />
      </ComposerFooter>
    </div>
  );
}
