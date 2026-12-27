import { firstOf } from '@shared-kernel/domain/item-at';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  ArtifactReaderPort,
  ArtifactRecord,
} from '@work/application/ports/artifact-reader.port';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import type { ChatToolDeclaration } from '@work/application/ports/chat-tool-extensions.port';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textIn,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';
import { audienceOf } from '@work/application/services/artifact-viewing.service';
import { continuedMainChat } from '@work/application/services/continued-main-chat';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ArtifactAccess } from '@work/domain/services/artifact-access';
import { artifactFormatOf } from '@work/domain/value-objects/artifact-format';
import { ArtifactTitle } from '@work/domain/value-objects/artifact-title.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

interface Usable extends ArtifactRecord {
  readonly publishedHere: boolean;
}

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
    private readonly mains: Pick<ChatReaderPort, 'mainOf'>,
    private readonly artifacts: Pick<ArtifactReaderPort, 'ofAgent'>,
    private readonly files: Pick<AttachmentStorePort, 'open'>,
  ) {
    super();
  }

  protected override briefed(): Promise<string> {
    return Promise.resolve(
      '## Artifacts you published\n\nYour workspace doesn’t keep the files. Before you change an artifact, read its newest version with `spotlight tools call read-artifact --title "…"`. Change that text and publish it with the same title and the same kind of file, so nothing gets lost. Without `--title` you get a list. An artifact with `publishedHere: false` comes from another conversation: publishing it from here makes a separate one, so say that to the person.',
    );
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const chat = await this.chats.find(ChatId.of(context.chatId));
    const found = chat ? await this.usableIn(chat) : [];
    const asked = textIn(inputs, 'title');

    if (asked === null) {
      return { artifacts: found.flatMap(summaryOf) };
    }

    const title = ArtifactTitle.of(asked).value;
    const artifact = found.find((each) => each.title === title);

    if (!artifact) {
      throw this.refused(
        'found no artifact with this title. Call it without --title to list them',
      );
    }

    return this.newestOf(artifact);
  }

  // Titles are unique only within a chat. Those that a new version from here goes to come first.
  private async usableIn(chat: Chat): Promise<readonly Usable[]> {
    if (!chat.scope.agent) {
      return [];
    }

    const home = (await continuedMainChat(chat, this.mains)) ?? chat.id;
    const all = await this.artifacts.ofAgent(chat.teamId, chat.scope.agent);
    const found = all
      .filter((each) =>
        ArtifactAccess.usableIn(
          { audience: audienceOf(each), chatId: ChatId.of(each.chatId) },
          chat,
        ),
      )
      .map((each) => ({ ...each, publishedHere: each.chatId === home.value }));

    return [
      ...found.filter((each) => each.publishedHere),
      ...found.filter((each) => !each.publishedHere),
    ];
  }

  private async newestOf(artifact: Usable): Promise<JsonValue> {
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
      publishedHere: artifact.publishedHere,
      text: new TextDecoder().decode(bytes),
    };
  }
}

const summaryOf = ({ title, versions, readerId, publishedHere }: Usable) =>
  versions.slice(0, 1).map((newest) => ({
    title,
    version: newest.number,
    file: newest.file.name,
    publishedAt: newest.publishedAt.toISOString(),
    sharedWithTeam: readerId === null,
    publishedHere,
  }));
