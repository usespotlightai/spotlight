import type { AddBuiltInIntegrationCommand } from '@integrations/application/commands/add-built-in-integration.command';
import type { IntegrationCreation } from '@integrations/application/services/integration-creation.service';
import type { OfferedIntegrations } from '@integrations/application/services/offered-integrations.service';
import type { ResourceCreated } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';

export class AddBuiltInIntegrationHandler implements CommandHandlerPort<
  AddBuiltInIntegrationCommand,
  ResourceCreated | null
> {
  constructor(
    private readonly offered: OfferedIntegrations,
    private readonly creation: IntegrationCreation,
    private readonly ids: IdGeneratorPort,
  ) {}

  async execute(
    command: AddBuiltInIntegrationCommand,
  ): Promise<ResourceCreated | null> {
    try {
      const builtIn = this.offered.find(command.integration);

      // A team that has it already keeps its own, so each request can stand for itself.
      return builtIn
        ? await this.creation.create({
            teamId: command.teamId,
            actor: command.actor,
            idempotencyKey: this.ids.generate(),
            definition: builtIn.definition,
          })
        : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
