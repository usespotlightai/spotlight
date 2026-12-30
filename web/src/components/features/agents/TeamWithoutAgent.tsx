import { Plus } from 'lucide-react';
import { useState } from 'react';

import { NewAgentDialog } from '@/components/features/agents/NewAgentDialog';
import { NoAgents } from '@/components/features/agents/NoAgents';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { useTeamsWithAgents } from '@/hooks/api/useAgents';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { teamCrumb } from '@/lib/team-crumb';

type TeamWithoutAgentProps = {
  slug: string;
  teamId: string;
  // Whether the person came here to ask an agent about something.
  asking: boolean;
  onDecline: () => void;
};

/** Asks for the team's first agent. */
export function TeamWithoutAgent({
  slug,
  teamId,
  asking,
  onDecline,
}: TeamWithoutAgentProps) {
  const { data: workspace } = useWorkspace(slug);
  const teams = useTeamsWithAgents(slug, workspace?.teams ?? []);
  const team = teams.find((each) => each.id === teamId);
  // Null until the person opens or closes the dialog.
  const [chosen, setCreating] = useState<boolean | null>(null);
  const creating = chosen ?? asking;

  return (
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
      <NoAgents
        action={
          <Button
            type="button"
            variant="outline"
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden className="size-3.5" />
            {t('agents.agentsPage.create')}
          </Button>
        }
      />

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
