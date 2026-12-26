import { Bot, Plus } from 'lucide-react';
import { useState } from 'react';

import { AgentRow } from '@/components/features/agents/AgentRow';
import { AGENT_COLUMNS } from '@/components/features/agents/columns';
import {
  type CreateAgent,
  NewAgentDialog,
} from '@/components/features/agents/NewAgentDialog';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { t } from '@/lib/i18n';
import type { Team } from '@/lib/team';
import { agentsIn } from '@/lib/team-agent';
import { cn } from '@/lib/utils';

type AgentsPageProps = {
  slug: string;
  teams: readonly Team[];
  onCreate: CreateAgent;
};

export function AgentsPage({ slug, teams, onCreate }: AgentsPageProps) {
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
        title={t('agents.agentNav.title')}
        actions={agents.length > 0 && create}
      />

      {agents.length === 0 ? (
        <Notice>
          <EmptyState
            icon={Bot}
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
          <div
            aria-hidden
            className={cn(
              'hidden h-8 items-center gap-3 px-3 text-muted-foreground text-xs @2xl/pane:grid',
              AGENT_COLUMNS,
            )}
          >
            <span>{t('agents.agentsPage.name')}</span>
            <span>{t('agents.agentsPage.role')}</span>
            <span>{t('agents.agentsPage.status')}</span>
            <span>{t('agents.agentsPage.team')}</span>
          </div>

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
        onCreate={onCreate}
      />
    </>
  );
}
