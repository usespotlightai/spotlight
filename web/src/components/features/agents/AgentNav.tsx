import { Shapes } from 'lucide-react';
import { useMatch } from 'react-router';

import { AgentLink } from '@/components/features/agents/AgentLink';
import { SidebarHeading } from '@/components/shell/layout/SidebarHeading';
import { SidebarLink } from '@/components/shell/layout/SidebarLink';
import { t } from '@/lib/i18n';
import type { Team } from '@/lib/team';
import { agentsIn, agentsPath, needsSomeone } from '@/lib/team-agent';

const SHOWN = 5;

type AgentNavProps = {
  slug: string;
  teams: readonly Team[];
};

export function AgentNav({ slug, teams }: AgentNavProps) {
  const open = useMatch(`/w/${slug}/team/:teamId/agents/:agentId/*`);

  if (teams.every((team) => team.agents === undefined)) {
    return null;
  }

  // One that waits for someone, or is open, always shows.
  const shown = agentsIn(teams).filter(
    ({ agent }, index) =>
      index < SHOWN ||
      needsSomeone(agent.mood) ||
      agent.id === open?.params.agentId,
  );

  return (
    <section>
      <SidebarHeading>{t('agents.agentNav.title')}</SidebarHeading>

      <ul className="flex flex-col gap-0.5">
        {shown.map(({ team, agent }) => (
          <AgentLink
            key={agent.id}
            slug={slug}
            teamId={team.id}
            teamName={teams.length > 1 ? team.name : undefined}
            agent={agent}
          />
        ))}

        <li>
          <SidebarLink to={agentsPath(slug)} icon={Shapes}>
            {t('agents.agentNav.all')}
          </SidebarLink>
        </li>
      </ul>
    </section>
  );
}
