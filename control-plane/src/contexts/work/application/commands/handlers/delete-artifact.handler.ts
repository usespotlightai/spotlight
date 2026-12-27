import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { DeleteArtifactCommand } from '@work/application/commands/artifact.commands';
import type { ArtifactLoader } from '@work/application/services/artifact-loader.service';
import type { ArtifactRepository } from '@work/domain/repositories/artifact.repository';

export class DeleteArtifactHandler implements CommandHandlerPort<
  DeleteArtifactCommand,
  void
> {
  constructor(
    private readonly loader: ArtifactLoader,
    private readonly artifacts: ArtifactRepository,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: DeleteArtifactCommand): Promise<void> {
    try {
      await this.transaction.inTransaction(async () => {
        const artifact = await this.loader.openedBy(
          command.teamId,
          command.artifactId,
          command.deletedBy,
        );

        await this.artifacts.remove(artifact.deleted());
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
