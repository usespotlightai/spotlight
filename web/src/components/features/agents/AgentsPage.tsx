import { Plus, Shapes } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { AgentColumns } from '@/components/features/agents/AgentColumns';
import { AgentRow } from '@/components/features/agents/AgentRow';
import { NewAgentDialog } from '@/components/features/agents/NewAgentDialog';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { t } from '@/lib/i18n';
import type { Team } from '@/lib/team';
import { agentPath, agentsIn } from '@/lib/team-agent';

type AgentsPageProps = {
  slug: string;
  teams: readonly Team[];
};

export function AgentsPage({ slug, teams }: AgentsPageProps) {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const agents = agentsIn(teams);
  const create = (
    <Button type="button" variant="outline" onClick={() => setCreating(true)}>
      <Plus aria-hidden className="size-3.5" />
      {t('agents.agentsPage.create')}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={
          <Breadcrumbs segments={[{ label: t('agents.agentNav.title') }]} />
        }
        actions={agents.length > 0 && create}
      />

      {agents.length === 0 ? (
        <Notice>
          <EmptyState
            icon={Shapes}
            title={t('agents.agentsPage.empty')}
            action={create}
          >
            {t('agents.agentsPage.emptyDescription')}
          </EmptyState>
        </Notice>
      ) : (
        <ScrollArea
          className="min-h-0 flex-1"
          contentClassName="min-h-full px-1.5 pt-2 pb-1.5"
        >
          <AgentColumns />

          <ul aria-label={t('agents.agentNav.title')}>
            {agents.map(({ team, agent }) => (
              <AgentRow
                key={agent.id}
                slug={slug}
                teamId={team.id}
                teamName={team.name}
                agent={agent}
              />
            ))}
          </ul>
        </ScrollArea>
      )}

      <NewAgentDialog
        open={creating}
        onOpenChange={setCreating}
        teams={teams}
        onCreated={(agent) =>
          void navigate(agentPath(slug, agent.teamId, agent.id))
        }
      />
    </>
  );
}
