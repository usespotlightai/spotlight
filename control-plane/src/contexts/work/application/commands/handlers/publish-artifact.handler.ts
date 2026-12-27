import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { PublishArtifactCommand } from '@work/application/commands/artifact.commands';
import type { PublishedArtifactDto } from '@work/application/dto/artifact.dto';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import type { ArtifactSource } from '@work/application/services/run-work';
import type { RunWorks } from '@work/application/services/run-works.service';
import { Artifact } from '@work/domain/aggregates/artifact.aggregate';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ArtifactNotPublishableError } from '@work/domain/exceptions/artifact-not-publishable.error';
import { InvalidArtifactError } from '@work/domain/exceptions/invalid-artifact.error';
import type { ArtifactRepository } from '@work/domain/repositories/artifact.repository';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ArtifactPublishing } from '@work/domain/services/artifact-publishing';
import { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import { ArtifactTitle } from '@work/domain/value-objects/artifact-title.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

const publishedDtoOf = (
  artifact: Artifact,
  version: number,
): PublishedArtifactDto => ({
  title: artifact.title.value,
  version,
  sharedWithTeam: artifact.audience.isTeam,
});

export class PublishArtifactHandler implements CommandHandlerPort<
  PublishArtifactCommand,
  PublishedArtifactDto | null
> {
  constructor(
    private readonly runs: RunWorks,
    private readonly chats: ChatRepository,
    private readonly mains: Pick<ChatReaderPort, 'mainOf'>,
    private readonly artifacts: ArtifactRepository,
    private readonly files: FilesLoader,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(
    command: PublishArtifactCommand,
  ): Promise<PublishedArtifactDto | null> {
    try {
      const work = await this.runs.workLeasedBy(
        command.runId,
        command.runnerId,
      );

      if (!work) {
        return null;
      }

      const source = work.artifactSource;

      if (!source) {
        throw new ArtifactNotPublishableError(
          'only an agent of the team can publish',
        );
      }

      return await this.transaction.inTransaction(() =>
        this.publishedFrom(source, command),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async publishedFrom(
    source: ArtifactSource,
    command: PublishArtifactCommand,
  ): Promise<PublishedArtifactDto> {
    // Nobody can delete the chat or its agent until this is stored, so no artifact outlives them by accident.
    const chat = await this.chats.findUnchanging(source.chatId);

    if (!chat) {
      throw new ArtifactNotPublishableError('the chat was deleted');
    }

    const place = {
      startedBy: chat.startedBy,
      scope: chat.scope,
      wokenFromOutside: source.wokenFromOutside,
    };
    const agent = ArtifactPublishing.allowedFor(place);
    const runId = RunId.of(command.runId);
    const file = firstOf(
      await this.files.uploadedBy(runId, chat.workspaceId, [command.file]),
    );

    if (!file) {
      throw new InvalidArtifactError('needs a file');
    }

    const title = ArtifactTitle.of(command.title ?? file.name);
    const published = { file, runId, at: this.clock.now() };
    const home = await this.homeOf(chat);
    const existing = await this.artifacts.titled(home, title);
    const artifact = existing
      ? existing.republish(published)
      : Artifact.publish({
          id: ArtifactId.of(this.ids.generate()),
          workspaceId: chat.workspaceId,
          teamId: chat.teamId,
          chatId: home,
          agent,
          title,
          audience: ArtifactPublishing.audienceOf(place),
          ...published,
        });

    if (artifact !== existing) {
      await (existing
        ? this.artifacts.save(artifact)
        : this.artifacts.add(artifact));
      await this.files.takenIn(chat.workspaceId, [file]);
    }

    return publishedDtoOf(
      artifact,
      (artifact.versionOf(file.id) ?? artifact.latest).number.value,
    );
  }

  // A thread that a person started has the artifacts of the main chat, so both add versions to the same ones.
  private async homeOf({ id, teamId, scope }: Chat): Promise<ChatId> {
    return (
      (scope.continuesMain && scope.agent
        ? await this.mains.mainOf(teamId, scope.agent)
        : null) ?? id
    );
  }
}
