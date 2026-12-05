import { SandboxServerCard } from '@/components/features/sandbox/SandboxServerCard';
import { CopyBlock } from '@/components/shared/CopyBlock';
import type { TaskServerResponseDto } from '@/lib/api';
import { forwardCommand } from '@/lib/forward-command';

const stoppedHint = (
  opening: boolean,
  starting: boolean,
  forwardable: boolean,
): string | null => {
  if (opening) {
    return 'Opening the task’s sandbox. The server starts once it is ready.';
  }
  if (starting) {
    return forwardable
      ? 'Starting. Your browser shows it once it listens.'
      : 'Starting. It opens here once it listens.';
  }

  return forwardable
    ? null
    : 'Stopped. Click to start it again with the same command, without the run’s secrets.';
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
            Open it on your computer
          </p>
          <CopyBlock
            text={forwardCommand(taskId, server.port)}
            label="Copy command"
          />
        </div>
      )}
    </div>
  );
}
