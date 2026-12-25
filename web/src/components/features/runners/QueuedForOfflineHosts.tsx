import { Translated } from '@/components/shared/Translated';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { isAdmin } from '@/lib/role';
import { offlineWordsOf, type QuietHosts } from '@/lib/run-waiting';
import { addHostPath } from '@/lib/runner';

type QueuedForOfflineHostsProps = {
  slug: string;
  quiet: QuietHosts;
  what: 'chat' | 'run';
};

const LINK =
  'rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

export function QueuedForOfflineHosts({
  slug,
  quiet,
  what,
}: QueuedForOfflineHostsProps) {
  const { data: workspace } = useWorkspace(slug);
  const admin = workspace ? isAdmin(workspace.role) : false;
  const none = quiet.hosts.length === 0;
  const only = quiet.hosts.length === 1;
  const add = <TrailLink to={addHostPath(slug)} className={LINK} />;

  return (
    <span className="min-w-0 text-muted-foreground">
      {offlineWordsOf(quiet, what)}{' '}
      {admin && none && (
        <TrailLink to={addHostPath(slug)} className={LINK}>
          {t('runners.queuedForOfflineHosts.addAHost')}
        </TrailLink>
      )}
      {admin && !none && (
        <Translated
          message={
            only
              ? 'runners.queuedForOfflineHosts.startItOrAddAnother'
              : 'runners.queuedForOfflineHosts.startOneOrAddAnother'
          }
          parts={{ add }}
        />
      )}
      {!admin &&
        (none
          ? t('runners.queuedForOfflineHosts.askAnAdminToAdd')
          : only
            ? t('runners.queuedForOfflineHosts.askAnAdminToStartIt')
            : t('runners.queuedForOfflineHosts.askAnAdminToStartOne'))}
    </span>
  );
}
