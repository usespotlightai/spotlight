import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { panelSearch } from '@/lib/agent-view';
import { t } from '@/lib/i18n';
import { since } from '@/lib/since';
import type { AgentEntry, AgentThread } from '@/lib/team-agent';

const ROW =
  'group/replies flex w-fit items-center gap-2 rounded-md py-0.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring';

const authorOf = (entry: AgentEntry): string => {
  if (entry.kind === 'person') {
    return entry.person.id;
  }

  return entry.kind === 'agent' ? entry.agent.id : entry.kind;
};

type ThreadRepliesProps = {
  thread: AgentThread;
};

export function ThreadReplies({ thread }: ThreadRepliesProps) {
  const last = thread.replies[thread.replies.length - 1];
  const speakers = thread.replies.filter(
    (reply, at) =>
      thread.replies.findIndex(
        (other) => authorOf(other) === authorOf(reply),
      ) === at,
  );

  return (
    <TrailLink
      to={{ search: panelSearch({ thread: thread.entryId }) }}
      className={ROW}
    >
      <span aria-hidden className="flex items-center gap-1">
        {speakers.map((entry) =>
          entry.kind === 'person' ? (
            <PersonAvatar
              key={entry.person.id}
              person={entry.person}
              className="data-[size=sm]:size-5"
            />
          ) : (
            entry.kind === 'agent' && (
              <AgentAvatar key={entry.agent.id} look={entry.agent.look} still />
            )
          ),
        )}
      </span>
      <span className="font-medium text-foreground underline-offset-2 group-hover/replies:underline">
        {t('agents.threadReplies.replies', { count: thread.replies.length })}
      </span>
      <span className="text-muted-foreground">{since(last.at)}</span>
    </TrailLink>
  );
}
