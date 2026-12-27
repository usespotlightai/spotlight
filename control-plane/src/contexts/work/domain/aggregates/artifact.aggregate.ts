import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ArtifactVersion } from '@work/domain/entities/artifact-version.entity';
import { ArtifactDeleted } from '@work/domain/events/artifact-deleted.event';
import { ArtifactPublished } from '@work/domain/events/artifact-published.event';
import { ArtifactShared } from '@work/domain/events/artifact-shared.event';
import { UnknownArtifactError } from '@work/domain/exceptions/unknown-artifact.error';
import { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import type { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import type { ArtifactTitle } from '@work/domain/value-objects/artifact-title.vo';
import { ArtifactVersionNumber } from '@work/domain/value-objects/artifact-version-number.vo';
import type { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

interface ArtifactState {
  readonly id: ArtifactId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  // The chat it belongs to: the main chat, also when a thread of it published the artifact. A team artifact can outlive
  // it.
  readonly chatId: ChatId;
  // Null once the agent is deleted and the artifact stays with its person.
  readonly agent: AgentId | null;
  readonly title: ArtifactTitle;
  readonly audience: ArtifactAudience;
  // Oldest first, numbered from 1 without a gap.
  readonly versions: readonly ArtifactVersion[];
  readonly version: number;
}

export interface PublishedFile {
  readonly file: Attachment;
  readonly runId: RunId;
  readonly at: Date;
}

export class Artifact extends EventRecorder {
  private constructor(private readonly state: ArtifactState) {
    super();
  }

  static publish(
    input: Omit<ArtifactState, 'versions' | 'version'> & PublishedFile,
  ): Artifact {
    const { file, runId, at, ...state } = input;
    const published = new Artifact({
      ...state,
      versions: [
        ArtifactVersion.of({
          number: ArtifactVersionNumber.first(),
          file,
          runId,
          publishedAt: at,
        }),
      ],
      version: 0,
    });
    published.recordPublished();

    return published;
  }

  static rehydrate(state: ArtifactState): Artifact {
    if (
      state.versions.length === 0 ||
      state.versions.some((each, at) => each.number.value !== at + 1)
    ) {
      throw new InconsistentStateError(
        'artifact',
        'needs versions numbered from 1 without a gap',
      );
    }

    return new Artifact(state);
  }

  get id(): ArtifactId {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.teamId;
  }

  get chatId(): ChatId {
    return this.state.chatId;
  }

  get agent(): AgentId | null {
    return this.state.agent;
  }

  get title(): ArtifactTitle {
    return this.state.title;
  }

  get audience(): ArtifactAudience {
    return this.state.audience;
  }

  get versions(): readonly ArtifactVersion[] {
    return this.state.versions;
  }

  get version(): number {
    return this.state.version;
  }

  get latest(): ArtifactVersion {
    const latest = itemAt(this.state.versions, this.state.versions.length - 1);

    if (!latest) {
      throw new InconsistentStateError('artifact', 'has no version');
    }

    return latest;
  }

  versionOf(file: AttachmentId): ArtifactVersion | null {
    return (
      this.state.versions.find((each) => each.file.id.equals(file)) ?? null
    );
  }

  // The same file again is the same version, so a request that is sent twice publishes once.
  republish({ file, runId, at }: PublishedFile): Artifact {
    if (this.versionOf(file.id)) {
      return this;
    }

    const next = this.with({
      versions: [
        ...this.state.versions,
        ArtifactVersion.of({
          number: this.latest.number.next,
          file,
          runId,
          publishedAt: at,
        }),
      ],
    });
    next.recordPublished();

    return next;
  }

  // Final: the team keeps every version it can open, and gets the later ones too.
  shareWithTeam(by: UserId): Artifact {
    if (this.audience.isTeam) {
      return this;
    }

    if (!this.audience.equals(ArtifactAudience.only(by))) {
      throw new UnknownArtifactError(this.id.value);
    }

    const shared = this.with({ audience: ArtifactAudience.team() });
    shared.record(
      new ArtifactShared(this.id, this.workspaceId, this.teamId, by),
    );

    return shared;
  }

  // Null when the artifact goes with its agent. A private one stays with its person.
  withoutAgent(): Artifact | null {
    return this.audience.isTeam ? null : this.with({ agent: null });
  }

  // A private artifact goes with its chat. The team keeps what was shared with it.
  get goesWithChat(): boolean {
    return !this.audience.isTeam;
  }

  deleted(): Artifact {
    const gone = this.with({});
    gone.record(
      new ArtifactDeleted(
        this.id,
        this.workspaceId,
        this.teamId,
        this.audience.person,
        this.state.versions.map((each) => each.file.id),
      ),
    );

    return gone;
  }

  equals(other: Artifact): boolean {
    return this.id.equals(other.id);
  }

  private recordPublished(): void {
    this.record(
      new ArtifactPublished(
        this.id,
        this.workspaceId,
        this.teamId,
        this.audience.person,
        this.latest.number,
      ),
    );
  }

  private with(
    part: Partial<Pick<ArtifactState, 'agent' | 'audience' | 'versions'>>,
  ): Artifact {
    const next = new Artifact({ ...this.state, ...part });
    next.inheritEvents(this);

    return next;
  }
}
