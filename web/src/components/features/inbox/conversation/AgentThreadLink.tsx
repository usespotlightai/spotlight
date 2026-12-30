import { Link, useParams } from 'react-router';

import { useAgentsOfTeam } from '@/hooks/api/useAgents';
import { panelSearch } from '@/lib/agent-view';
import { t } from '@/lib/i18n';
import type { Note } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { agentPath } from '@/lib/team-agent';

type AgentThreadLinkProps = {
  /** Where an agent looked at the question before people got it. */
  thread: NonNullable<Note['agentThread']>;
  teamId: string | undefined;
};

/** Shows nothing for an agent that is gone. */
export function AgentThreadLink({ thread, teamId }: AgentThreadLinkProps) {
  const { slug } = useParams();
  const agent = useAgentsOfTeam(slug, teamId).find(
    (each) => each.id === thread.agentId,
  );

  return agent && nonEmpty(slug) && nonEmpty(teamId) ? (
    <Link
      to={`${agentPath(slug, teamId, agent.id)}${panelSearch({ thread: thread.chatId })}`}
      className="self-start text-muted-foreground text-xs outline-none hover:text-foreground hover:underline focus-visible:underline"
    >
      {t('inbox.agentNote.openThread', { name: agent.name })}
    </Link>
  ) : null;
}
