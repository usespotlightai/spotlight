import { ConfigPlan } from '@/components/features/insights/changes/ConfigPlan';
import { Button } from '@/components/ui/button';
import { useOpenLeftCandidatePullRequest } from '@/hooks/api/useMaintenance';
import { configPlan } from '@/lib/config-plan';
import { t } from '@/lib/i18n';
import { refusalOf, type SearchHandOver } from '@/lib/maintenance';
import { configChangesOf } from '@/lib/station-config';

type SearchHandOverNoteProps = {
  teamId: string;
  handOver: SearchHandOver;
};

// The best candidate a search left to the team: why, what it changes, and its config pull request to open.
export function SearchHandOverNote({
  teamId,
  handOver,
}: SearchHandOverNoteProps) {
  const open = useOpenLeftCandidatePullRequest();
  const entries = configPlan(configChangesOf(handOver.changes));

  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground text-sm">{handOver.evidence}</p>
      {entries.length > 0 && <ConfigPlan entries={entries} />}
      {open.isError && (
        <p role="alert" className="text-destructive text-sm">
          {refusalOf(open.error.message)}
        </p>
      )}
      {open.isSuccess ? (
        <p className="text-muted-foreground text-sm">
          {t('maintenance.searchHandOverNote.spotlightIsOpeningItsConfig')}
        </p>
      ) : (
        <div>
          <Button
            disabled={open.isPending}
            onClick={() => open.mutate({ teamId, searchId: handOver.searchId })}
          >
            {t('maintenance.searchHandOverNote.openConfigPullRequest')}
          </Button>
        </div>
      )}
    </div>
  );
}
