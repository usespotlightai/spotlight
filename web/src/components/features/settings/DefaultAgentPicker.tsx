import { ChevronsUpDown } from 'lucide-react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { lookOf } from '@/lib/agent-response';
import type { TeamAgentResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

const NONE = '';

type DefaultAgentPickerProps = {
  line: string;
  agents: readonly TeamAgentResponseDto[];
  // The key that the line names. It can be one that the team does not have.
  chosen: string | null;
  // Without it, only what is chosen shows.
  onChoose?: (agent: string | null) => void;
};

function Agent({ agent }: { agent: TeamAgentResponseDto }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <AgentAvatar look={lookOf(agent.avatar)} still small className="size-4" />
      <span className="truncate">{agent.name}</span>
    </span>
  );
}

export function DefaultAgentPicker({
  line,
  agents,
  chosen,
  onChoose,
}: DefaultAgentPickerProps) {
  const agent = agents.find((each) => each.key === chosen);
  const shown = agent ? (
    <Agent agent={agent} />
  ) : (
    (chosen ?? t('settings.lineAgents.none'))
  );

  if (!onChoose) {
    return (
      <span className="flex min-w-0 px-2 text-muted-foreground text-sm">
        {shown}
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t('settings.lineAgents.label', {
          line,
          agent: agent?.name ?? chosen ?? t('settings.lineAgents.none'),
        })}
        className="flex h-7 pointer-coarse:h-10 max-w-48 items-center gap-1.5 rounded-md px-2 text-muted-foreground text-sm outline-none transition-colors hover:bg-accent hover:text-foreground data-[popup-open]:bg-accent"
      >
        {shown}
        <ChevronsUpDown className="size-3 shrink-0" aria-hidden />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" sideOffset={6} className="min-w-44">
        <DropdownMenuRadioGroup
          value={chosen ?? NONE}
          onValueChange={(next: string) =>
            onChoose(next === NONE ? null : next)
          }
        >
          <DropdownMenuRadioItem value={NONE}>
            {t('settings.lineAgents.none')}
          </DropdownMenuRadioItem>
          {agents.map((each) => (
            <DropdownMenuRadioItem key={each.id} value={each.key}>
              <Agent agent={each} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
