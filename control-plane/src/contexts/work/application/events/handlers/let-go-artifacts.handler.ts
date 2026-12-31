import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { eachOnItsOwn } from '@shared-kernel/application/services/each-on-its-own';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Artifact } from '@work/domain/aggregates/artifact.aggregate';
import type { ArtifactRepository } from '@work/domain/repositories/artifact.repository';
import type { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

// Keeps the artifacts in step with the chats, agents and teams they belong to. Safe to repeat.
export class LetGoArtifacts {
  constructor(
    private readonly artifacts: ArtifactRepository,
    private readonly transaction: TransactionPort,
  ) {}

  async ofChat(chatId: ChatId): Promise<void> {
    await this.each(
      await this.artifacts.idsOfChat(chatId),
      async (artifact) => {
        if (artifact.goesWithChat) {
          await this.artifacts.remove(artifact.deleted());
        }
      },
    );
  }

  async ofAgent(agentId: AgentId): Promise<void> {
    await this.each(await this.artifacts.idsOfAgent(agentId), (artifact) =>
      this.artifacts.remove(artifact.deleted()),
    );
  }

  async ofTeam(teamId: TeamId): Promise<void> {
    await this.each(await this.artifacts.idsOfTeam(teamId), (artifact) =>
      this.artifacts.remove(artifact.deleted()),
    );
  }

  private async each(
    ids: readonly ArtifactId[],
    settle: (artifact: Artifact) => Promise<void>,
  ): Promise<void> {
    await eachOnItsOwn(
      ids,
      (id) =>
        this.transaction.inTransaction(async () => {
          const artifact = await this.artifacts.find(id);

          if (artifact) {
            await settle(artifact);
          }
        }),
      'Could not delete some artifacts',
    );
  }
}
