import { Plus } from 'lucide-react';
import { useState } from 'react';

import { AgentChats } from '@/components/features/agent/AgentChats';
import { AgentPageSkeleton } from '@/components/features/agents/AgentPageSkeleton';
import { NewAgentDialog } from '@/components/features/agents/NewAgentDialog';
import { NoAgents } from '@/components/features/agents/NoAgents';
import { TeamSectionPage } from '@/components/features/team/TeamSectionPage';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { Notice } from '@/components/shared/Notice';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { useTeamsWithAgents } from '@/hooks/api/useAgents';
import { useHasChats } from '@/hooks/api/useHasChats';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { failed, loading } from '@/lib/query';
import { teamCrumb } from '@/lib/team-crumb';

type TeamWithoutAgentProps = {
  slug: string;
  teamId: string;
  // Whether the person came here to ask an agent about something.
  asking: boolean;
  onDecline: () => void;
};

/** Asks for the team's first agent. Chats from before stay readable. */
export function TeamWithoutAgent({
  slug,
  teamId,
  asking,
  onDecline,
}: TeamWithoutAgentProps) {
  const { data: workspace } = useWorkspace(slug);
  const teams = useTeamsWithAgents(slug, workspace?.teams ?? []);
  const team = teams.find((each) => each.id === teamId);
  const hasChats = useHasChats(teamId);
  // Null until the person opens or closes the dialog.
  const [chosen, setCreating] = useState<boolean | null>(null);
  const creating = chosen ?? asking;
  const create = (
    <Button type="button" variant="outline" onClick={() => setCreating(true)}>
      <Plus aria-hidden className="size-3.5" />
      {t('agents.agentsPage.create')}
    </Button>
  );

  if (loading(hasChats)) {
    return <AgentPageSkeleton />;
  }

  return (
    <>
      {hasChats.data === false ? (
        <>
          <PageHeader
            title={
              <Breadcrumbs
                segments={[
                  ...(team ? [teamCrumb(slug, team)] : []),
                  { label: t('agents.agentNav.title') },
                ]}
              />
            }
          />
          <NoAgents action={create} />
        </>
      ) : (
        <TeamSectionPage section="agent" actions={create}>
          {failed(hasChats) ? (
            <Notice>
              <CouldNotLoad
                what={t('agent.agentChats.loadErrorSubject')}
                retrying={hasChats.isFetching}
                onRetry={() => void hasChats.refetch()}
              />
            </Notice>
          ) : (
            <AgentChats slug={slug} teamId={teamId} />
          )}
        </TeamSectionPage>
      )}

      {/* The page leads to the new agent by itself, with what the person asks about. */}
      <NewAgentDialog
        open={creating}
        onOpenChange={(open) => {
          setCreating(open);
          if (!open) {
            onDecline();
          }
        }}
        teams={teams}
        teamId={teamId}
        onCreated={() => setCreating(false)}
      />
    </>
  );
}
