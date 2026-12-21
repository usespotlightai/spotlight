import type { RunnerEgressPort } from '@runners/application/ports/runner-egress.port';
import type { RecordEgressRefusalCommand } from '@runs/application/commands/egress.commands';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

// A runner behind an egress that Spotlight refuses never claims its work. The refusal is kept with that runner, so that the provision that expires can say why. Keeping it is best effort: the egress is refused whether or not it is kept.
export class RecordEgressRefusalHandler implements CommandHandlerPort<
  RecordEgressRefusalCommand,
  void
> {
  constructor(
    private readonly egress: RunnerEgressPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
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
      this.logger.error(
        { err: error },
        'Spotlight refused an egress but could not keep the refusal with its runner, so an expired provision will not say why',
      );
    }
  }
}
