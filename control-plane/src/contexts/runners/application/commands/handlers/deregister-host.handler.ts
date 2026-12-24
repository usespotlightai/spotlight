import type { DeregisterHostCommand } from '@runners/application/commands/host.commands';
import type { HostDeregisteredDto } from '@runners/application/dto/host-heartbeat.dto';
import type { RunnerAuthenticatorPort } from '@runners/application/ports/runner-authenticator.port';
import type { SandboxUpkeepPort } from '@runners/application/ports/sandbox-upkeep.port';
import { deregisterHost } from '@runners/application/services/runner-host-revisions';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

export class DeregisterHostHandler implements CommandHandlerPort<
  DeregisterHostCommand,
  HostDeregisteredDto
> {
  constructor(
    private readonly authenticator: RunnerAuthenticatorPort,
    private readonly hosts: RunnerHostRepository,
    private readonly sandboxes: SandboxUpkeepPort,
    private readonly logger: LoggerPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: DeregisterHostCommand): Promise<HostDeregisteredDto> {
    try {
      const authenticated = await this.authenticator.authenticate(
        command.credential,
      );

      if (!authenticated) {
        return { outcome: 'unauthorized' };
      }

      const source = CredentialSource.of(
        authenticated.source.kind,
        authenticated.source.id,
      );

      await deregisterHost(
        this.hosts,
        HostId.of(command.hostId),
        (known) => known.admits(source, authenticated.workspaceId),
        (known) => this.endSandboxesOn(known.id),
      );

      return { outcome: 'deregistered' };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // The warm sandboxes drain first, so that they do not count as lost.
  private async endSandboxesOn(hostId: HostId): Promise<void> {
    await this.orLogged(
      hostId,
      'Draining the warm sandboxes of a host that signed off',
      () => this.sandboxes.drainWarmOn(hostId),
    );
    await this.orLogged(
      hostId,
      'Ending the sandboxes of a host that signed off',
      () => this.sandboxes.loseAllOn(hostId, this.clock.now()),
    );
  }

  // A host signs off only once, so Spotlight removes it whether its sandboxes ended or not.
  private async orLogged(
    hostId: HostId,
    doing: string,
    work: () => Promise<void>,
  ): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error({ err: error, hostId: hostId.value }, doing);
    }
  }
}
