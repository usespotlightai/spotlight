import { SandboxServerCard } from '@/components/features/sandbox/SandboxServerCard';
import { CopyBlock } from '@/components/shared/CopyBlock';
import type { TaskServerResponseDto } from '@/lib/api';
import { forwardCommand } from '@/lib/forward-command';
import { t } from '@/lib/i18n';

const stoppedHint = (
  opening: boolean,
  starting: boolean,
  forwardable: boolean,
): string | null => {
  if (opening) {
    return t('sandbox.sandboxServerDetails.opening');
  }
  if (starting) {
    return forwardable
      ? t('sandbox.sandboxServerDetails.startingInBrowser')
      : t('sandbox.sandboxServerDetails.startingHere');
  }

  return forwardable ? null : t('sandbox.sandboxServerDetails.stopped');
};

export function SandboxServerDetails({
  taskId,
  server,
  opening,
  starting,
  forwardable,
}: {
  taskId: string;
  server: TaskServerResponseDto;
  opening: boolean;
  starting: boolean;
  forwardable: boolean;
}) {
  const hint =
    server.state === 'stopped'
      ? stoppedHint(opening, starting, forwardable)
      : null;

  return (
    <div className="flex flex-col gap-3">
      <SandboxServerCard server={server} />
      {server.state === 'stopped' ? (
        hint === null ? null : (
          <p className="text-muted-foreground text-xs">{hint}</p>
        )
      ) : forwardable ? null : (
        <div className="flex flex-col gap-1.5">
          <p className="text-muted-foreground text-xs">
            {t('sandbox.sandboxServerDetails.openLocally')}
          </p>
          <CopyBlock
            text={forwardCommand(taskId, server.port)}
            label={t('sandbox.sandboxServerDetails.copyCommand')}
          />
        </div>
      )}
    </div>
  );
}
