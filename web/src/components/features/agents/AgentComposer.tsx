import type { ComponentProps } from 'react';

import { ChatInput } from '@/components/shared/chat-input/ChatInput';
import { useChatDraft } from '@/hooks/useChatDraft';

export type SendToAgent = NonNullable<
  ComponentProps<typeof ChatInput>['onSend']
>;

type AgentComposerProps = {
  slug: string;
  // Where what is not sent yet is kept.
  draftKey: string;
  label: string;
  placeholder: string;
  onSend: SendToAgent;
};

export function AgentComposer({
  slug,
  draftKey,
  label,
  placeholder,
  onSend,
}: AgentComposerProps) {
  const draft = useChatDraft(slug, draftKey, '');

  return (
    <ChatInput
      slug={slug}
      label={label}
      placeholder={placeholder}
      pending={false}
      settings={null}
      draft={draft}
      onSend={onSend}
    />
  );
}
