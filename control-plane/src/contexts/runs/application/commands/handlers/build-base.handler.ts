import type { RunnerAuthenticatorPort } from '@runners/application/ports/runner-authenticator.port';
import type { BuildBaseCommand } from '@runs/application/commands/base-build.commands';
import type { OrderedBaseBuildDto } from '@runs/application/dto/base-build.dto';
import type { BaseBuildOrdersPort } from '@runs/application/ports/base-build-orders.port';
import type { WarmLinesPort } from '@runs/application/ports/warm-lines.port';
import { BaseOrder } from '@runs/domain/value-objects/base-order.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';

export class BuildBaseHandler implements CommandHandlerPort<
  BuildBaseCommand,
  OrderedBaseBuildDto
> {
  constructor(
    private readonly authenticator: RunnerAuthenticatorPort,
    private readonly lines: WarmLinesPort,
    private readonly builds: BaseBuildOrdersPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: BuildBaseCommand): Promise<OrderedBaseBuildDto> {
    try {
      const authenticated = await this.authenticator.authenticate(
        command.credential,
      );

      if (!authenticated) {
        return { outcome: 'unauthorized' };
      }

      const address = TeamAddress.parse(command.line);
      const line = await this.lines.at(authenticated.workspaceId, address);

      if (!line) {
        throw BaseOrder.unknownLine(address);
      }

      const order = BaseOrder.of({
        address,
        line,
        kept: authenticated.workingCopies
          ? WorkingCopyStoreName.of(authenticated.workingCopies.store)
          : null,
        name: command.name,
        from: command.from,
      });
      const build = await this.builds.order(
        order,
        authenticated.source,
        this.clock.now(),
      );

      return { outcome: 'ordered', build };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
