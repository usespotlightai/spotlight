import { PanelRight } from 'lucide-react';
import type { Ref } from 'react';

import { PrivateMark } from '@/components/features/agents/PrivateMark';
import { OpenInEditor } from '@/components/features/editor/OpenInEditor';
import { IconAction } from '@/components/shared/IconAction';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { type Team, teamPath } from '@/lib/team';
import { agentPath, type TeamAgent } from '@/lib/team-agent';

type AgentPageHeaderProps = {
  slug: string;
  team: Team;
  agent: TeamAgent;
  // What is shown of the agent, where that is not its team's conversation.
  within: string | undefined;
  inTeamChat: boolean;
  inPrivate: boolean;
  // The private chat that is open, once it is known.
  privateChatId: string | undefined;
  panelShown: boolean;
  toggleRef: Ref<HTMLButtonElement>;
  onTogglePanel: () => void;
};

export function AgentPageHeader({
  slug,
  team,
  agent,
  within,
  inTeamChat,
  inPrivate,
  privateChatId,
  panelShown,
  toggleRef,
  onTogglePanel,
}: AgentPageHeaderProps) {
  return (
    <PageHeader
      title={
        <Breadcrumbs
          segments={[
            {
              label: team.name,
              avatar: team.name,
              to: teamPath(slug, team.id),
            },
            {
              label: agent.name,
              to: inTeamChat ? undefined : agentPath(slug, team.id, agent.id),
            },
            ...(nonEmpty(within) ? [{ label: within }] : []),
          ]}
        />
      }
      trailing={inPrivate && <PrivateMark />}
      actions={
        <>
          {nonEmpty(privateChatId) && (
            <OpenInEditor
              slug={slug}
              target={{ kind: 'chat', id: privateChatId }}
            />
          )}
          <IconAction
            ref={toggleRef}
            label={
              panelShown
                ? t('agents.agentPage.hidePanel')
                : t('agents.agentPage.showPanel')
            }
            expanded={panelShown}
            onClick={onTogglePanel}
          >
            <PanelRight />
          </IconAction>
        </>
      }
    />
  );
}
