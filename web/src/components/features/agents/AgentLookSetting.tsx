import { ChevronsUpDown } from 'lucide-react';
import { useId } from 'react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentLookPicker } from '@/components/features/agents/AgentLookPicker';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import type { AgentLook } from '@/lib/agent-avatar';
import { t } from '@/lib/i18n';

type AgentLookSettingProps = {
  name: string;
  look: AgentLook;
  onChange: (look: AgentLook) => void;
};

export function AgentLookSetting({
  name,
  look,
  onChange,
}: AgentLookSettingProps) {
  const id = useId();
  const label = t('settings.avatarSetting.change', { name });

  return (
    <Popover>
      <PopoverTrigger
        aria-label={label}
        className="-mr-2 flex h-9 items-center gap-1.5 rounded-md pr-2 pl-1 outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-accent pointer-coarse:h-11"
      >
        <AgentAvatar look={look} still className="size-8" />
        <ChevronsUpDown
          aria-hidden
          className="size-3 shrink-0 text-muted-foreground"
        />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={label}
        // The row of colours has room of its own below it, for the ring and for touch.
        className="w-[min(20rem,calc(100vw-2rem))] px-3 pt-3 pb-2 pointer-coarse:pb-0"
      >
        <AgentLookPicker id={id} look={look} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}
