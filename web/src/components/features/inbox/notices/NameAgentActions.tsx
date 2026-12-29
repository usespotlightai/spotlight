import { useState } from 'react';
import { useNavigate } from 'react-router';

import { NewAgentDialog } from '@/components/features/agents/NewAgentDialog';
import { Button } from '@/components/ui/button';
import { useTeamsWithAgents } from '@/hooks/api/useAgents';
import { useResolveInboxNotice } from '@/hooks/api/useResolveInboxNotice';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import type { InboxNotice } from '@/lib/inbox';
import { agentPath } from '@/lib/team-agent';

type NameAgentActionsProps = {
  slug: string;
  notice: InboxNotice;
};

export function NameAgentActions({ slug, notice }: NameAgentActionsProps) {
  const navigate = useNavigate();
  const { data: workspace } = useWorkspace(slug);
  const teams = useTeamsWithAgents(slug, workspace?.teams ?? []);
  const resolve = useResolveInboxNotice();
  const [naming, setNaming] = useState(false);

  if (!notice.resolvable || notice.teamId === null) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => setNaming(true)}>
          {notice.linkLabel}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={resolve.isPending}
          onClick={() => resolve.mutate({ slug, noticeId: notice.id })}
        >
          {t('inbox.nameAgentActions.dismiss')}
        </Button>
      </div>

      {resolve.isError && (
        <p role="alert" className="text-destructive text-sm">
          {t('inbox.nameAgentActions.dismissError')}
        </p>
      )}

      <NewAgentDialog
        open={naming}
        onOpenChange={setNaming}
        teams={teams}
        teamId={notice.teamId}
        onCreated={(agent) =>
          void navigate(agentPath(slug, agent.teamId, agent.id))
        }
      />
    </div>
  );
}
