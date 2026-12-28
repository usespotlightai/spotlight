import { useState } from 'react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentDot } from '@/components/features/agents/AgentDot';
import { SidebarLink } from '@/components/shell/layout/SidebarLink';
import { nonEmpty } from '@/lib/non-empty';
import { agentPath, doingOf, type TeamAgent } from '@/lib/team-agent';

type AgentLinkProps = {
  slug: string;
  teamId: string;
  // Absent where every agent is in the same team.
  teamName?: string;
  agent: TeamAgent;
};

export function AgentLink({ slug, teamId, teamName, agent }: AgentLinkProps) {
  const [greeting, setGreeting] = useState(false);

  return (
    <li
      onPointerEnter={() => setGreeting(true)}
      onPointerLeave={() => setGreeting(false)}
    >
      <SidebarLink
        to={agentPath(slug, teamId, agent.id)}
        detail={doingOf(agent)}
        lead={
          <AgentAvatar
            look={agent.look}
            mood={agent.mood}
            small
            greeting={greeting}
            className="-mx-1 size-[22px]"
          />
        }
        trailing={
          nonEmpty(teamName) ? (
            <span className="block max-w-24 truncate font-normal text-muted-foreground text-xs">
              {teamName}
            </span>
          ) : undefined
        }
      >
        <span className="flex items-center gap-2">
          <span className="truncate">{agent.name}</span>
          <span className="sr-only">{doingOf(agent)}</span>
          <AgentDot agent={agent} />
        </span>
      </SidebarLink>
    </li>
  );
}
