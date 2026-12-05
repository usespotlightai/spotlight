import type { ReactElement } from 'react';

import { SandboxServerPill } from '@/components/features/sandbox/SandboxServerPill';
import type { TaskServerResponseDto } from '@/lib/api';

export function SandboxServerPills({
  taskId,
  servers,
}: {
  taskId: string;
  servers: readonly TaskServerResponseDto[];
}): ReactElement[] {
  return servers.map((server) => (
    <SandboxServerPill key={server.port} taskId={taskId} server={server} />
  ));
}
