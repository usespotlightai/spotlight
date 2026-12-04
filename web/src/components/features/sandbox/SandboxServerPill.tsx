import { Globe } from 'lucide-react';
import { useState } from 'react';

import { SandboxServerCard } from '@/components/features/sandbox/SandboxServerCard';
import { CopyBlock } from '@/components/shared/CopyBlock';
import { Button } from '@/components/ui/button';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card';
import type { TaskServerResponseDto } from '@/lib/api';
import { desktopApp } from '@/lib/desktop';
import { forwardCommand } from '@/lib/forward-command';
import { serverLabel } from '@/lib/server-label';
import { toast } from '@/lib/toast';

export function SandboxServerPill({
  taskId,
  server,
}: {
  taskId: string;
  server: TaskServerResponseDto;
}) {
  const label = serverLabel(server);
  const forward = desktopApp()?.forward;
  const command = forwardCommand(taskId, server.port);
  const [forwarding, setForwarding] = useState(false);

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

  return (
    <HoverCard>
      <HoverCardTrigger
        delay={100}
        render={
          <Button
            variant="outline"
            className="max-w-64"
            disabled={forwarding}
            onClick={forward ? open : undefined}
          />
        }
        data-slot="sandbox-server-pill"
        aria-label={
          forward
            ? `Open ${label} on port ${server.port} on this computer`
            : `${label} on port ${server.port}`
        }
      >
        <Globe aria-hidden />
        <span className="truncate">{label}</span>
        <span className="text-muted-foreground tabular-nums">
          {server.port}
        </span>
      </HoverCardTrigger>
      <HoverCardContent className="w-80 p-3">
        <div className="flex flex-col gap-3">
          <SandboxServerCard server={server} />
          {forward ? (
            <p className="text-muted-foreground text-xs">
              Click to open it in your browser on this computer.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              <p className="text-muted-foreground text-xs">
                Open it on your computer
              </p>
              <CopyBlock text={command} label="Copy command" />
            </div>
          )}
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}
