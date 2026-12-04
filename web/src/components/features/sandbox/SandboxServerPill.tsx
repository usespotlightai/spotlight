import { LoaderCircle, Play } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { SandboxServerCard } from '@/components/features/sandbox/SandboxServerCard';
import { CopyBlock } from '@/components/shared/CopyBlock';
import { Button } from '@/components/ui/button';
import {
  HoverCardTrigger,
  type HoverCardHandle,
} from '@/components/ui/hover-card';
import { useStartingServer } from '@/hooks/useStartingServer';
import type { TaskServerResponseDto } from '@/lib/api';
import { desktopApp } from '@/lib/desktop';
import { forwardCommand } from '@/lib/forward-command';
import { serverLabel } from '@/lib/server-label';
import { toast } from '@/lib/toast';

export function SandboxServerPill({
  taskId,
  server,
  card,
}: {
  taskId: string;
  server: TaskServerResponseDto;
  card: HoverCardHandle<ReactNode>;
}) {
  const label = serverLabel(server);
  const forward = desktopApp()?.forward;
  const command = forwardCommand(taskId, server.port);
  const [forwarding, setForwarding] = useState(false);
  const { stopped, opening, starting, startAgain } = useStartingServer(
    taskId,
    server,
  );

  const failed = () =>
    toast.add({
      type: 'error',
      title: `Sorry, port ${server.port} could not be opened`,
      description:
        'The server stopped, or its sandbox is not running. Please try again.',
    });

  const open = () => {
    if (!forward) {
      return;
    }

    setForwarding(true);
    void forward(taskId, server.port)
      .then((url) => {
        if (url === null) {
          failed();
        }
      }, failed)
      .finally(() => setForwarding(false));
  };

  const onClick = stopped ? startAgain : forward ? open : undefined;

  const ariaLabel = opening
    ? `Opening the sandbox to start ${label} on port ${server.port}`
    : starting
      ? `Starting ${label} on port ${server.port}`
      : stopped
        ? `Start ${label} on port ${server.port} again`
        : forward
          ? `Open ${label} on port ${server.port} on this computer`
          : `${label} on port ${server.port}`;

  const details = (
    <div className="flex flex-col gap-3">
      <SandboxServerCard server={server} />
      {stopped ? (
        <p className="text-muted-foreground text-xs">
          {opening
            ? 'Opening the task’s sandbox. The server starts once it is ready.'
            : starting
              ? 'Starting. It opens here once it listens.'
              : 'Stopped. Click to start it again with the same command, without the run’s secrets.'}
        </p>
      ) : forward ? null : (
        <div className="flex flex-col gap-1.5">
          <p className="text-muted-foreground text-xs">
            Open it on your computer
          </p>
          <CopyBlock text={command} label="Copy command" />
        </div>
      )}
    </div>
  );

  return (
    <HoverCardTrigger
      handle={card}
      payload={details}
      delay={100}
      render={
        <Button
          variant="outline"
          className={stopped ? 'max-w-64 text-muted-foreground' : 'max-w-64'}
          disabled={forwarding || starting}
          onClick={onClick}
        />
      }
      data-slot="sandbox-server-pill"
      data-state={starting ? 'starting' : server.state}
      aria-label={ariaLabel}
    >
      {starting ? (
        <LoaderCircle aria-hidden className="animate-spin" />
      ) : stopped ? (
        <Play aria-hidden />
      ) : null}
      <span className="truncate">{label}</span>
      <span className="text-muted-foreground tabular-nums">{server.port}</span>
    </HoverCardTrigger>
  );
}
