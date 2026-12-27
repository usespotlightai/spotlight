import { firstOf } from '@shared-kernel/domain/item-at';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  ArtifactReaderPort,
  ArtifactRecord,
} from '@work/application/ports/artifact-reader.port';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { ChatToolDeclaration } from '@work/application/ports/chat-tool-extensions.port';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textIn,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';
import { audienceOf } from '@work/application/services/artifact-viewing.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ArtifactAccess } from '@work/domain/services/artifact-access';
import { artifactFormatOf } from '@work/domain/value-objects/artifact-format';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

const LARGEST = 500_000;

const READABLE: readonly string[] = ['page', 'markdown', 'text'];

export class ReadArtifactTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'read-artifact',
    description:
      'List the artifacts you published, or read the newest version of one.',
    readOnly: true,
    inputs: [
      textInput('title', 'The artifact to read. Leave it out to list them all'),
    ],
  };

  constructor(
    private readonly chats: Pick<ChatRepository, 'find'>,
    private readonly artifacts: ArtifactReaderPort,
    private readonly files: Pick<AttachmentStorePort, 'open'>,
  ) {
    super();
  }

  protected override briefed(): Promise<string> {
    return Promise.resolve(
      '## Artifacts you published\n\nYour workspace doesn’t keep the files. Before you change an artifact, read its newest version with `spotlight tools call read-artifact --title "…"`. Change that text and publish it with the same title and the same kind of file, so nothing gets lost. Without `--title` you get a list.',
    );
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const chat = await this.chats.find(ChatId.of(context.chatId));
    const found = chat ? await this.usableIn(chat) : [];
    const title = textIn(inputs, 'title');

    if (title === null) {
      return { artifacts: found.flatMap(summaryOf) };
    }

    const artifact = found.find((each) => each.title === title);

    if (!artifact) {
      throw this.refused(
        'found no artifact with this title. Call it without --title to list them',
      );
    }

    return this.newestOf(artifact);
  }

  private async usableIn(chat: Chat): Promise<readonly ArtifactRecord[]> {
    if (!chat.scope.agent) {
      return [];
    }

    // Where people from outside the team can read along, only what was published there.
    return chat.scope.staysInTeam
      ? (await this.artifacts.ofAgent(chat.teamId, chat.scope.agent)).filter(
          (each) => ArtifactAccess.usableIn(audienceOf(each), chat),
        )
      : this.artifacts.ofChat(chat.teamId, chat.id);
  }

  private async newestOf(artifact: ArtifactRecord): Promise<JsonValue> {
    const newest = firstOf(artifact.versions);

    if (!newest) {
      throw this.refused('found no version of it');
    }

    const file = Attachment.rehydrate(newest.file);

    if (!READABLE.includes(artifactFormatOf(file))) {
      throw this.refused(`can only read text, and ${file.name} is not text`);
    }

    if (file.size > LARGEST) {
      throw this.refused(`can’t read ${file.name}, because it is too large`);
    }

    const { bytes } = await this.files.open(
      WorkspaceId.of(artifact.workspaceId),
      file,
    );

    return {
      title: artifact.title,
      version: newest.number,
      file: file.name,
      text: new TextDecoder().decode(bytes),
    };
  }
}

const summaryOf = ({ title, versions, readerId }: ArtifactRecord) =>
  versions.slice(0, 1).map((newest) => ({
    title,
    version: newest.number,
    file: newest.file.name,
    publishedAt: newest.publishedAt.toISOString(),
    sharedWithTeam: readerId === null,
  }));
