import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { DeleteHostCommand } from '@runners/application/commands/host.commands';
import type { HostDeletedDto } from '@runners/application/dto/host-heartbeat.dto';
import type { HostOutageLocksPort } from '@runners/application/ports/host-outage-locks.port';
import { endOutageIfLastHostOf } from '@runners/application/services/end-outage-if-last-host-of';
import { deregisterHost } from '@runners/application/services/runner-host-revisions';
import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { HostOutageRepository } from '@runners/domain/repositories/host-outage.repository';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { forbiddenTo } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class DeleteHostHandler implements CommandHandlerPort<
  DeleteHostCommand,
  HostDeletedDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly hosts: RunnerHostRepository,
    private readonly outages: HostOutageRepository,
    private readonly locks: HostOutageLocksPort,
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

      await this.deleted(known);

      return { outcome: 'deleted' };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // The host can move to another pool or trust until its lock is held. It is then deleted there.
  private async deleted(known: RunnerHost): Promise<void> {
    const { id, workspaceId } = known;
    let host: RunnerHost | null = known;

    while (host?.belongsTo(workspaceId)) {
      if (await this.deletedFrom(host.source, known)) {
        return;
      }

      host = await this.hosts.find(id);
    }
  }

  private deletedFrom(
    source: CredentialSource,
    { id, workspaceId }: RunnerHost,
  ): Promise<boolean> {
    return this.locks.holding(source, async () => {
      const removed = await deregisterHost(this.hosts, id, (current) =>
        current.admits(source, workspaceId),
      );

      if (removed) {
        await endOutageIfLastHostOf(source, {
          hosts: this.hosts,
          outages: this.outages,
          now: this.clock.now(),
        });
      }

      return removed;
    });
  }
}
