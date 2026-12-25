import type { TaskServerResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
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
            ? t('sandbox.sandboxServerCard.listensOnAddressPortPort', {
                address: server.address,
                port: server.port,
              })
            : t('sandbox.sandboxServerCard.listenedOnAddressPortPort', {
                address: server.address,
                port: server.port,
              })}
        </p>
      </div>

      {server.command.length > 0 && (
        <p className="break-all text-foreground text-xs">
          {server.command.join(' ')}
        </p>
      )}

      {server.cwd.length > 0 && (
        <p className="break-all text-muted-foreground text-xs">
          {t('sandbox.sandboxServerCard.inCwd', { cwd: server.cwd })}
        </p>
      )}
    </div>
  );
}
