import type { CreateIntegrationCommand } from '@integrations/application/commands/create-integration.command';
import type { IntegrationCreation } from '@integrations/application/services/integration-creation.service';
import type { ResourceCreated } from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

export class CreateIntegrationHandler implements CommandHandlerPort<
  CreateIntegrationCommand,
  ResourceCreated | null
> {
  constructor(private readonly creation: IntegrationCreation) {}

  async execute(
    command: CreateIntegrationCommand,
  ): Promise<ResourceCreated | null> {
    try {
      return await this.creation.create(command);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
