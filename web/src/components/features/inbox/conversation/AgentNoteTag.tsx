import { Link, useParams } from 'react-router';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { Translated } from '@/components/shared/Translated';
import { useAgentsOfTeam } from '@/hooks/api/useAgents';
import type { Note } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { agentPath } from '@/lib/team-agent';

type AgentNoteTagProps = {
  agent: NonNullable<Note['agent']>;
  /** The station it answered. Absent for words to the team only. */
  answered?: string;
  /** It was tagged and has not replied yet. */
  working?: boolean;
  teamId: string | undefined;
};

export function AgentNoteTag({
  agent,
  answered,
  working = false,
  teamId,
}: AgentNoteTagProps) {
  const { slug } = useParams();
  const known = useAgentsOfTeam(slug, teamId).find(
    (each) => each.id === agent.id,
  );
  const name =
    known && nonEmpty(slug) && nonEmpty(teamId) ? (
      <Link
        to={agentPath(slug, teamId, agent.id)}
        className="font-medium text-foreground outline-none hover:underline focus-visible:underline"
      />
    ) : (
      <span className="font-medium text-foreground" />
    );

  return (
    <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
      {known && (
        <AgentAvatar
          look={known.look}
          mood={working ? 'working' : 'idle'}
          still={!working}
          small
          className="-my-1 -ml-0.5 size-5"
        />
      )}
      <span>
        {nonEmpty(answered) ? (
          <Translated
            message="inbox.agentNote.answered"
            values={{ name: agent.name, station: answered }}
            parts={{ agent: name }}
          />
        ) : (
          <Translated
            message={
              working ? 'inbox.agentNote.working' : 'inbox.agentNote.toTeam'
            }
            values={{ name: agent.name }}
            parts={{ agent: name }}
          />
        )}
      </span>
    </span>
  );
}
