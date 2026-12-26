import { Server } from 'lucide-react';

import { AddHostLink } from '@/components/features/runners/AddHostLink';
import { TurnOnPoolLink } from '@/components/features/runners/TurnOnPoolLink';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import type { PlatformPool } from '@/hooks/usePlatformPool';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type NoHostsYetProps = {
  slug: string;
  adds: boolean;
  platformPool: PlatformPool | null;
  poolOn: boolean;
};

const wordsOf = ({
  adds,
  platformPool,
  poolOn,
}: NoHostsYetProps): { title: string; description: string } => {
  if (platformPool && poolOn) {
    const { name } = platformPool;

    return {
      title: t('runners.noHostsYet.title'),
      description: adds
        ? t('runners.noHostsYet.descriptionWithPool', { name })
        : t('runners.noHostsYet.poolForMember', { name }),
    };
  }

  if (platformPool) {
    const { name, path } = platformPool;

    return {
      title: t('runners.noHostsYet.titleForChoice'),
      description: nonEmpty(path)
        ? adds
          ? t('runners.noHostsYet.descriptionForChoice', { name })
          : t('runners.noHostsYet.turnOn', { name })
        : adds
          ? t('runners.noHostsYet.addOrAsk', { name })
          : t('runners.noHostsYet.descriptionToAsk', { name }),
    };
  }

  return {
    title: t('runners.noHostsYet.title'),
    description: adds
      ? t('runners.noHostsYet.descriptionForAdmin')
      : t('runners.noHostsYet.descriptionForMember'),
  };
};

export function NoHostsYet(props: NoHostsYetProps) {
  const { slug, adds, platformPool, poolOn } = props;
  const { title, description } = wordsOf(props);
  const turnsOn = !poolOn && nonEmpty(platformPool?.path);

  return (
    <Notice>
      <EmptyState
        icon={Server}
        title={title}
        action={
          (turnsOn || adds) && (
            <div className="flex flex-wrap justify-center gap-2">
              {turnsOn && (
                <TurnOnPoolLink
                  name={platformPool.name}
                  path={platformPool.path}
                />
              )}
              {adds && (
                <AddHostLink
                  slug={slug}
                  label={t('runners.noHostsYet.addFirstHost')}
                />
              )}
            </div>
          )
        }
      >
        {description}
      </EmptyState>
    </Notice>
  );
}
