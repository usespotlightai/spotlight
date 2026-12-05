import type { ReactNode } from 'react';

import { SandboxServerDetails } from '@/components/features/sandbox/SandboxServerDetails';
import { Button } from '@/components/ui/button';
import {
  HoverCardTrigger,
  type HoverCardHandle,
} from '@/components/ui/hover-card';
import { useForwardingServer } from '@/hooks/useForwardingServer';
import { useStartingServer } from '@/hooks/useStartingServer';
import type { TaskServerResponseDto } from '@/lib/api';
import { serverLabel } from '@/lib/server-label';

type PillState = {
  readonly opening: boolean;
  readonly starting: boolean;
  readonly stopped: boolean;
  readonly forwardable: boolean;
};

const pillName = (
  label: string,
  port: number,
  { opening, starting, stopped, forwardable }: PillState,
): string => {
  if (opening) {
    return `Opening the sandbox to start ${label} on port ${port}`;
  }
  if (starting) {
    return `Starting ${label} on port ${port}`;
  }
  if (stopped) {
    return forwardable
      ? `Start ${label} on port ${port} again and open it on this computer`
      : `Start ${label} on port ${port} again`;
  }

  return forwardable
    ? `Open ${label} on port ${port} on this computer`
    : `${label} on port ${port}`;
};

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
  const { forwardable, forwarding, open, openOnceStarted } =
    useForwardingServer(taskId, server.port);
  const { stopped, opening, starting, startAgain } = useStartingServer(
    taskId,
    server,
  );
  const startAndOpen = () => {
    startAgain();
    openOnceStarted();
  };
  const startClick = forwardable ? startAndOpen : startAgain;
  const onClick = stopped ? startClick : forwardable ? open : undefined;

  const details = (
    <SandboxServerDetails
      taskId={taskId}
      server={server}
      opening={opening}
      starting={starting}
      forwardable={forwardable}
    />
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
      aria-label={pillName(label, server.port, {
        opening,
        starting,
        stopped,
        forwardable,
      })}
    >
      <span className="truncate">{label}</span>
      <span className="text-muted-foreground tabular-nums">{server.port}</span>
    </HoverCardTrigger>
  );
}
