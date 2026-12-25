import { useState } from 'react';

import { CreatePoolForm } from '@/components/features/runners/CreatePoolForm';
import { HostConnection } from '@/components/features/runners/HostConnection';
import { CopyBlock } from '@/components/shared/CopyBlock';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { Step } from '@/components/shared/steps/Step';
import { Steps } from '@/components/shared/steps/Steps';
import { useCreateRunnerPool } from '@/hooks/api/useCreateRunnerPool';
import { useRunnerPools } from '@/hooks/api/useRunnerPools';
import { useTimeout } from '@/hooks/useTimeout';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { installCommand, suggestedPoolName } from '@/lib/runner';

const MOVE_ON_MS = 2_000;

type AddHostStepsProps = {
  slug: string;
  workspaceId: string;
};

export function AddHostSteps({ slug, workspaceId }: AddHostStepsProps) {
  const creating = useCreateRunnerPool(workspaceId);
  const created = creating.data;
  const pools = useRunnerPools(workspaceId);
  const [movedOn, setMovedOn] = useState(false);
  const later = useTimeout();

  const at = !created ? 1 : movedOn ? 3 : 2;

  const [picked, setPicked] = useState<{ step: number; at: number } | null>(
    null,
  );
  const shown = picked?.at === at ? picked.step : at;
  const suggested = suggestedPoolName(
    (pools.data ?? []).map((pool) => pool.key),
  );
  const pick = (step: number) => () => setPicked({ step, at });

  return (
    <Steps>
      <Step
        title={t('runners.addHostSteps.createAPool')}
        description={t('runners.addHostSteps.poolHostsThatShareOne')}
        open={shown === 1}
        onOpen={created ? pick(1) : undefined}
      >
        {pools.isPending ? (
          <LoadingStatus label={t('runners.addHostSteps.loadingThePools')}>
            <Skeleton className="block h-[3.25rem] w-full max-w-md rounded-md" />
          </LoadingStatus>
        ) : (
          <CreatePoolForm
            suggestedName={suggested}
            creating={creating.isPending || Boolean(created)}
            refusal={creating.error ? messageOf(creating.error) : null}
            onCreate={(name) => creating.mutate(name)}
            onEdit={() => creating.error && creating.reset()}
          />
        )}
      </Step>

      <Step
        title={
          created
            ? t('runners.addHostSteps.addTheMachineToThe', { key: created.key })
            : t('runners.addHostSteps.addTheMachineToThePool')
        }
        description={t('runners.addHostSteps.runThisCommandOnThe')}
        open={shown === 2}
        onOpen={created ? pick(2) : undefined}
      >
        {created && (
          <div className="flex flex-col gap-2">
            <CopyBlock
              text={installCommand()}
              label={t('runners.addHostSteps.copyCommand')}
              focused
              onCopy={() => later(() => setMovedOn(true), MOVE_ON_MS)}
            />
            <CopyBlock
              text={created.token}
              label={t('runners.addHostSteps.copyPoolToken')}
            />
          </div>
        )}
      </Step>

      <Step
        title={t('runners.addHostSteps.waitForTheHostTo')}
        description={t('runners.addHostSteps.theAgentImageDownloadTakes')}
        open={shown === 3}
        onOpen={created ? pick(3) : undefined}
      >
        {created && <HostConnection slug={slug} pool={created.key} />}
      </Step>
    </Steps>
  );
}
