import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { DeleteHostCommand } from '@runners/application/commands/host.commands';
import type { HostDeletedDto } from '@runners/application/dto/host-heartbeat.dto';
import { deregisterHost } from '@runners/application/services/runner-host-revisions';
import { HostOutageVersionConflictError } from '@runners/domain/exceptions/host-outage-version-conflict.error';
import type { HostOutageRepository } from '@runners/domain/repositories/host-outage.repository';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { forbiddenTo } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';

export class DeleteHostHandler implements CommandHandlerPort<
  DeleteHostCommand,
  HostDeletedDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly hosts: RunnerHostRepository,
    private readonly outages: HostOutageRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: DeleteHostCommand): Promise<HostDeletedDto | null> {
    try {
      const id = HostId.of(command.hostId);
      const known = await this.hosts.find(id);
      const permissions = known
        ? await this.access.permissionsIn(known.workspaceId, command.principal)
        : null;

      if (!known || !permissions || permissions.slug !== command.slug) {
        return null;
      }

      if (!permissions.scopes.has('runners')) {
        return forbiddenTo('runners');
      }

      await this.transaction.inTransaction(async () => {
        await deregisterHost(this.hosts, id, (current) =>
          current.belongsTo(known.workspaceId),
        );
        await this.endOutageIfLastHostOf(known.source);
      });

      return { outcome: 'deleted' };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async endOutageIfLastHostOf(source: CredentialSource): Promise<void> {
    const outage = await this.outages.ofSource(source);
    const now = this.clock.now();

    if (
      outage?.isOverOnceHostsAreDeleted({
        remaining: await this.hosts.servingThrough(source),
        now,
      })
    ) {
      try {
        await this.outages.remove(outage.end(now));
      } catch (error) {
        if (!(error instanceof HostOutageVersionConflictError)) {
          throw error;
        }
      }
    }
  }
}
