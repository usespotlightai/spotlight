import type { ReactNode } from 'react';

import { ChatInput } from '@/components/shared/chat-input/ChatInput';

type ClosedChatInputProps = {
  slug: string;
  label: string;
  placeholder: string;
  because: string;
  next?: ReactNode;
  settings: ReactNode;
  below?: ReactNode;
  onStop?: () => void;
};

// A text bar that takes no message says why, in sight rather than in a
// tooltip, and offers what to do instead when there is something (QA R6-41).
export function ClosedChatInput({
  slug,
  label,
  placeholder,
  because,
  next,
  settings,
  below,
  onStop,
}: ClosedChatInputProps) {
  return (
    <div data-slot="closed-chat-input" className="flex flex-col gap-2">
      <ChatInput
        disabled
        slug={slug}
        label={label}
        placeholder={placeholder}
        settings={settings}
        below={below}
        running={onStop !== undefined}
        onStop={onStop}
      />

      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 pb-3 text-center text-muted-foreground text-xs">
        <p>{because}</p>
        {next}
      </div>
    </div>
  );
}
