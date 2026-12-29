import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ShareArtifactCommand } from '@work/application/commands/artifact.commands';
import type { ArtifactLoader } from '@work/application/services/artifact-loader.service';
import type { ArtifactRepository } from '@work/domain/repositories/artifact.repository';

export class ShareArtifactHandler implements CommandHandlerPort<
  ShareArtifactCommand,
  void
> {
  constructor(
    private readonly loader: ArtifactLoader,
    private readonly artifacts: ArtifactRepository,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: ShareArtifactCommand): Promise<void> {
    try {
      await this.transaction.inTransaction(async () => {
        const artifact = await this.loader.openedBy(
          command.teamId,
          command.artifactId,
          command.sharedBy,
        );
        const shared = artifact.shareWithTeam(UserId.of(command.sharedBy));

        if (shared !== artifact) {
          await this.artifacts.save(shared);
        }
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
