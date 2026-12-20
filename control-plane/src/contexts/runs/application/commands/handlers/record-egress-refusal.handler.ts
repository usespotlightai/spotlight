import type { RunnerEgressPort } from '@runners/application/ports/runner-egress.port';
import type { RecordEgressRefusalCommand } from '@runs/application/commands/egress.commands';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

// A runner behind an egress that Spotlight refuses never claims its work. The refusal is kept with that runner, so that the provision that expires can say why.
export class RecordEgressRefusalHandler implements CommandHandlerPort<
  RecordEgressRefusalCommand,
  void
> {
  constructor(
    private readonly egress: RunnerEgressPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: RecordEgressRefusalCommand): Promise<void> {
    try {
      const now = this.clock.now();
      const shared = await this.egress.sharedWith(command.token);
      const authorized = shared
        ? await this.egress.authorizeRunner(
            shared,
            command.proxyCredential,
            now,
          )
        : null;

      if (!authorized) {
        await this.egress.refused(command.proxyCredential, now);
      }
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
