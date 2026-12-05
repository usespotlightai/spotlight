import { useState, type ReactElement, type ReactNode } from 'react';

import { SandboxServerPill } from '@/components/features/sandbox/SandboxServerPill';
import {
  createHoverCardHandle,
  HoverCard,
  HoverCardContent,
} from '@/components/ui/hover-card';
import type { TaskServerResponseDto } from '@/lib/api';

export function SandboxServerPills({
  taskId,
  servers,
}: {
  taskId: string;
  servers: readonly TaskServerResponseDto[];
}): ReactElement[] {
  const [card] = useState(() => createHoverCardHandle<ReactNode>());

  return [
    ...servers.map((server) => (
      <SandboxServerPill
        key={server.port}
        taskId={taskId}
        server={server}
        card={card}
      />
    )),
    <HoverCard key="card" handle={card}>
      {({ payload }) => (
        <HoverCardContent className="w-80 p-3">{payload}</HoverCardContent>
      )}
    </HoverCard>,
  ];
}
