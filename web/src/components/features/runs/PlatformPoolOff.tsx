import { Translated } from '@/components/shared/Translated';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import type { PlatformPool } from '@/hooks/usePlatformPool';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { isAdmin } from '@/lib/role';
import { addHostPath } from '@/lib/runner';

type PlatformPoolOffProps = {
  slug: string;
  platformPool: PlatformPool;
};

const LINK =
  'rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

// What a person can do about a run or chat that waits because the workspace has not turned the platform pool on. It does not promise a start: the work may use secrets that the pool may not have.
export function PlatformPoolOff({
  slug,
  platformPool: { name, path },
}: PlatformPoolOffProps) {
  const { data: workspace } = useWorkspace(slug);
  const adds = workspace ? isAdmin(workspace.role) : false;
  const values = { name };
  const add = <TrailLink to={addHostPath(slug)} className={LINK} />;

  if (nonEmpty(path)) {
    const on = <TrailLink to={path} className={LINK} />;

    return adds ? (
      <Translated
        message="runs.platformPoolOff.turnOnOrAdd"
        parts={{ on, add }}
        values={values}
      />
    ) : (
      <Translated
        message="runs.platformPoolOff.turnOn"
        parts={{ on }}
        values={values}
      />
    );
  }

  return adds ? (
    <Translated
      message="runs.platformPoolOff.addOrAsk"
      parts={{ add }}
      values={values}
    />
  ) : (
    t('runs.platformPoolOff.ask', values)
  );
}
