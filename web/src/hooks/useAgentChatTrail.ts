import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { agentPath, type TeamAgent } from '@/lib/team-agent';
import { teamCrumb } from '@/lib/team-crumb';

/** The team, the agent once it is known, and the chat with it. */
export function useAgentChatTrail(
  slug: string | undefined,
  teamId: string | undefined,
  agent?: Pick<TeamAgent, 'id' | 'name'>,
  title?: string,
): BreadcrumbSegment[] {
  const { data: workspace } = useWorkspace(slug);
  const team = workspace?.teams.find((candidate) => candidate.id === teamId);

  return [
    ...(team && nonEmpty(slug)
      ? [
          teamCrumb(slug, team),
          ...(agent
            ? [{ label: agent.name, to: agentPath(slug, team.id, agent.id) }]
            : []),
        ]
      : []),
    { label: title ?? t('common.useAgentChatTrail.chat') },
  ];
}
