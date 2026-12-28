import { useState } from 'react';

import { AgentText } from '@/components/features/agent/AgentText';
import { Collapsible } from '@/components/shared/Collapsible';
import { DisclosureToggle } from '@/components/shared/DisclosureToggle';
import { useAgents } from '@/hooks/api/useAgents';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import type { Chat, ChatRenewal } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type ChatRenewedProps = {
  slug: string;
  chat: Chat;
  renewal: ChatRenewal;
};

/** Where an agent went on from its own summary of the chat. */
export function ChatRenewed({ slug, chat, renewal }: ChatRenewedProps) {
  const [open, setOpen] = useState(false);
  const { data: agents } = useAgents(slug);
  const { data: harnesses } = useHarnesses();
  const name =
    agents?.find((agent) => agent.id === chat.agentId)?.name ??
    t('agent.chatRenewed.agent');
  const harness = harnesses?.find((each) => each.id === chat.harness)?.name;

  return (
    <div className="flex flex-col">
      <DisclosureToggle open={open} onToggle={() => setOpen(!open)}>
        {renewal.reason === 'harness' && nonEmpty(harness)
          ? t('agent.chatRenewed.newHarness', { name, harness })
          : t('agent.chatRenewed.summarized', { name })}
      </DisclosureToggle>

      <Collapsible open={open} appear={false} lazy>
        <section
          aria-label={t('agent.chatRenewed.summary')}
          className="mt-2 ml-[5px] border-border border-l pl-3"
        >
          <AgentText text={renewal.summary} />
        </section>
      </Collapsible>
    </div>
  );
}
