import type { ComponentProps } from 'react';
import { useSearchParams } from 'react-router';

import { ToChatPlace } from '@/components/features/agents/ToChatPlace';

type AwayFromThreadPaneProps = ComponentProps<typeof ToChatPlace> & {
  // The thread that the pane shows, as the address names it.
  id: string;
};

/** Leads from the thread pane to a chat that is no thread. Only its own page says that a chat is private. */
export function AwayFromThreadPane({ id, ...place }: AwayFromThreadPaneProps) {
  const [search] = useSearchParams();

  // What was in the panel stays a moment longer. It leads nobody away who has gone on.
  return search.get('thread') === id && <ToChatPlace {...place} />;
}
