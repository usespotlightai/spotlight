import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AGENT_COLUMNS, WIDE_CELL } from '@/components/features/agents/columns';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import {
  agentPath,
  doingOf,
  needsSomeone,
  stateOf,
  type TeamAgent,
} from '@/lib/team-agent';
import { cn } from '@/lib/utils';

type AgentRowProps = {
  slug: string;
  teamId: string;
  teamName: string;
  agent: TeamAgent;
};

export function AgentRow({ slug, teamId, teamName, agent }: AgentRowProps) {
  return (
    <li
      className={cn(
        'relative grid min-h-11 items-center gap-3 rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-accent has-[a:focus-visible]:ring-1 has-[a:focus-visible]:ring-primary has-[a:focus-visible]:ring-inset',
        AGENT_COLUMNS,
      )}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <AgentAvatar
          look={agent.look}
          mood={agent.mood}
          small
          className="size-7 shrink-0"
        />
        <span className="flex min-w-0 flex-col">
          <TrailLink
            to={agentPath(slug, teamId, agent.id)}
            title={agent.name}
            className="truncate font-medium text-foreground outline-none after:absolute after:inset-0 after:rounded-md"
          >
            {agent.name}
          </TrailLink>
          <span className="truncate text-muted-foreground text-xs @2xl/pane:hidden">
            {agent.role}
          </span>
        </span>
      </span>

      <span
        title={agent.role}
        className={cn('truncate text-muted-foreground', WIDE_CELL)}
      >
        {agent.role}
      </span>

      <span
        title={doingOf(agent)}
        className="flex min-w-0 items-center gap-2 text-muted-foreground max-@2xl/pane:justify-end max-@2xl/pane:text-xs"
      >
        {needsSomeone(agent.mood) && (
          <span
            aria-hidden
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              agent.mood === 'stuck' ? 'bg-destructive' : 'bg-primary',
            )}
          />
        )}
        <span className="truncate @2xl/pane:hidden">{stateOf(agent)}</span>
        <span className={cn('truncate', WIDE_CELL)}>{doingOf(agent)}</span>
      </span>

      <span
        title={teamName}
        className={cn('truncate text-muted-foreground', WIDE_CELL)}
      >
        {teamName}
      </span>
    </li>
  );
}
