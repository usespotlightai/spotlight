import type { TaskServerResponseDto } from '@/lib/api';
import { serverLabel } from '@/lib/server-label';

export function SandboxServerCard({
  server,
}: {
  server: TaskServerResponseDto;
}) {
  return (
    <div data-slot="sandbox-server-card" className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-0.5">
        <p className="font-medium text-foreground text-sm leading-snug">
          {serverLabel(server)}
        </p>
        <p className="text-muted-foreground text-xs">
          {server.state === 'running'
            ? `Listens on ${server.address} port ${server.port}`
            : `Listened on ${server.address} port ${server.port}`}
        </p>
      </div>

      {server.command.length > 0 && (
        <p className="break-all text-foreground text-xs">
          {server.command.join(' ')}
        </p>
      )}

      {server.cwd.length > 0 && (
        <p className="break-all text-muted-foreground text-xs">
          In {server.cwd}
        </p>
      )}
    </div>
  );
}
