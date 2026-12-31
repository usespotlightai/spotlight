import type { Page } from '@shared-kernel/application/dto/page.dto';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { PageRequest } from '@work/application/dto/page.dto';
import type { RunWaitingDto } from '@work/application/dto/run-waiting.dto';
import type { AttachmentSummary } from '@work/application/ports/attachment-reader.port';
import type { InboxSection } from '@work/application/read-models/inbox-section';
import type {
  TaskNoteForm,
  TaskNoteKind,
} from '@work/domain/entities/task-note.entity';
import type { ApprovalStatus } from '@work/domain/lifecycles/approval.lifecycle';
import type {
  ConversationStanding,
  RunStanding,
} from '@work/domain/services/conversation-audience';
import type {
  InboxPart,
  InboxPartPreview,
} from '@work/domain/services/task-inbox';
import type { ApprovalSubjectKind } from '@work/domain/value-objects/approval-subject.vo';
import type { HoldEnd } from '@work/domain/value-objects/hold-end';
import type { InboxRequestForm } from '@work/domain/value-objects/inbox-request-form';
import type { MoveMaker } from '@work/domain/value-objects/note-move.vo';
import type { NoticeForm } from '@work/domain/value-objects/notice-form';
import type { Progress } from '@work/domain/value-objects/progress';
import type { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import type { VoiceKind } from '@work/domain/value-objects/voice.vo';

interface InboxAuthor {
  readonly id: string;
  readonly name: string;
  readonly image: string | null;
}

interface InboxPerson {
  readonly id: string;
  readonly name: string;
}

interface InboxApprovalInput {
  readonly name: string;
  readonly value: string;
}

export interface InboxApproval {
  readonly kind: ApprovalSubjectKind;
  readonly name: string;
  readonly because: string;
  readonly inputs: readonly InboxApprovalInput[];
  readonly status: ApprovalStatus;
  readonly edited: readonly InboxApprovalInput[] | null;
  readonly intent: string | null;
  readonly askedOf: InboxPerson | null;
}

export interface InboxConnection {
  readonly integration: string;
  readonly integrationName: string;
  readonly personId: string;
  readonly personName: string;
  readonly met: boolean;
  readonly newHost: string | null;
}

interface InboxResumption {
  readonly next: HoldEnd;
  readonly station: string;
  readonly summary: string | null;
}

export interface InboxFailure {
  readonly source: string;
  readonly code: string;
  readonly occurrences: number;
}

interface InboxMove {
  readonly station: string | null;
  readonly by: MoveMaker;
  readonly person: InboxAuthor | null;
  readonly why: string | null;
}

export interface InboxNote {
  readonly position: number;
  readonly kind: TaskNoteKind;
  readonly form: TaskNoteForm;
  readonly voice: VoiceKind;
  readonly station: string | null;
  readonly stationId: string;
  readonly stationColor: string;
  readonly stationPosition: number | null;
  readonly runId: string | null;
  readonly body: string;
  readonly attachments: readonly AttachmentSummary[];
  readonly at: Date;
  readonly author: InboxAuthor | null;
  readonly coAuthors: readonly InboxAuthor[];
  readonly agent: { readonly id: string; readonly name: string } | null;
  // The named agents that a person tagged in it.
  readonly tagged: readonly { readonly id: string; readonly name: string }[];
  // Where an agent looked at the question that it asks, the latest time.
  readonly agentThread: {
    readonly chatId: string;
    readonly agentId: string;
  } | null;
  // The position of the request that an agent says here what it thinks of.
  readonly viewOn: number | null;
  readonly source: string | null;
  readonly deferredTo: string | null;
  readonly readAt: Date | null;
  readonly approval: InboxApproval | null;
  readonly failure: InboxFailure | null;
  readonly connection: InboxConnection | null;
  readonly resumption: InboxResumption | null;
  readonly move: InboxMove | null;
  readonly suggestsClosing: boolean;
}

export interface InboxPartSummary extends InboxPart {
  readonly id: string;
  readonly form: InboxRequestForm | null;
  readonly about: string | null;
  // Nobody has answered or settled what it asked last, and this person is one of those it asks. Who only follows is not.
  readonly waitsForViewer: boolean;
  // Whoever opens a question first reads it for everybody it asks, so only of that person it is known that they saw it.
  readonly seenByViewer: boolean;
  // When the question it asked last was opened first. Null for one that nobody opened, and for a request.
  readonly openedAt: Date | null;
  // When there was last something to tell those it asks: the question it asked last, or a failure since that was new.
  readonly toldAt: Date;
  // It asks this person only because the assignee of the task cannot act on the team now.
  readonly standsIn: boolean;
}

interface InboxFirstUnread {
  readonly partId: string;
  readonly position: number | null;
}

interface InboxStation {
  readonly name: string | null;
  readonly color: string;
  readonly position: number;
}

interface InboxCurrentStation extends InboxStation {
  readonly latestRunId: string | null;
}

export interface InboxItemSummary {
  readonly kind: 'task';
  readonly id: string;
  readonly taskId: string;
  readonly teamId: string;
  readonly title: string;
  readonly description: string | null;
  readonly attachments: readonly AttachmentSummary[];
  readonly station: string | null;
  readonly stationColor: string;
  readonly stationPosition: number;
  readonly stationCount: number;
  readonly originStation: InboxStation;
  readonly currentStation: InboxCurrentStation;
  readonly createdAt: Date;
  readonly askedAt: Date;
  readonly resolved: boolean;
  readonly section: InboxSection;
  readonly standing: ConversationStanding | null;
  readonly answerable: boolean;
  readonly resolvable: boolean;
  readonly reopenable: boolean;
  readonly progress: Progress | null;
  // Why its queued run waits for a runner, while it is queued.
  readonly waiting: RunWaitingDto | null;
  readonly runId: string | null;
  readonly stoppableByYou: boolean;
  readonly unread: boolean;
  readonly failure: InboxFailure | null;
  readonly lastNote: InboxNote | null;
  readonly conversationId: string | null;
  readonly unreadCount: number;
  readonly latest: InboxPartPreview | null;
  readonly parts: readonly InboxPartSummary[];
  readonly firstUnread: InboxFirstUnread | null;
}

export interface InboxFoldedVisit {
  readonly first: InboxNote;
  readonly to: number;
  readonly endedAt: Date;
  readonly closing: InboxNote | null;
  readonly answers: readonly InboxNote[];
  readonly passedBack: boolean;
}

export interface InboxItemView extends InboxItemSummary {
  // The briefing of the station that opened the conversation. Only the item
  // opened carries it: the list never shows it (QA R6-48).
  readonly briefing: string | null;
  readonly notes: readonly InboxNote[];
  readonly folded: readonly InboxFoldedVisit[];
}

export interface InboxNoticeSummary {
  readonly kind: 'notice';
  readonly id: string;
  // Null for a notice about the whole workspace.
  readonly teamId: string | null;
  readonly form: NoticeForm;
  readonly headline: string;
  readonly points: readonly string[];
  readonly link: string;
  readonly linkLabel: string;
  readonly externalLink: {
    readonly url: string;
    readonly label: string;
  } | null;
  readonly askedAt: Date;
  readonly unread: boolean;
  readonly unreadCount: number;
  readonly resolved: boolean;
  readonly section: InboxSection;
  readonly resolvable: boolean;
  readonly reopenable: boolean;
  readonly ongoing: boolean;
}

export interface InboxRunSummary {
  readonly kind: 'run';
  readonly id: string;
  readonly taskId: string;
  readonly teamId: string;
  readonly title: string;
  readonly station: string;
  readonly stationColor: string;
  readonly stationPosition: number;
  readonly stationCount: number;
  readonly progress: Progress;
  readonly waiting: RunWaitingDto | null;
  readonly askedAt: Date;
  readonly unread: false;
  readonly unreadCount: 0;
  readonly resolved: false;
  readonly section: InboxSection;
  readonly standing: RunStanding;
  readonly reopenable: false;
  readonly stoppableByYou: boolean;
}

export interface InboxChatSummary {
  readonly kind: 'chat';
  readonly id: string;
  readonly teamId: string;
  // Null only for one from before every chat had an agent.
  readonly agentId: string | null;
  readonly title: string;
  readonly progress: Progress | null;
  readonly waiting: RunWaitingDto | null;
  readonly openProposals: number;
  readonly askedAt: Date;
  readonly unread: boolean;
  readonly unreadCount: number;
  readonly resolved: boolean;
  readonly section: InboxSection;
  readonly reopenable: boolean;
}

export type InboxEntrySummary =
  | InboxItemSummary
  | InboxNoticeSummary
  | InboxRunSummary
  | InboxChatSummary;

export const INBOX_READER = Symbol('INBOX_READER');

export interface InboxScope {
  readonly workspaceId: string;
  readonly viewer: UserId;
  readonly teamsSeen: ReadonlySet<string>;
  readonly teamsActedOn: ReadonlySet<string>;
  // And since when.
  readonly teamsJoined: ReadonlyMap<string, Date>;
  // Per team, everybody who can act on it now.
  readonly teamActors: ReadonlyMap<string, TeamActors>;
  // The viewer is an owner or an admin of the workspace, and sees its notices about the whole workspace.
  readonly isAdmin: boolean;
}

export interface InboxSubjects {
  readonly taskIds: readonly string[];
  readonly chatIds: readonly string[];
  readonly noticeIds: readonly string[];
}

export interface OpenInboxEntry {
  readonly subject: string;
  readonly at: Date;
  readonly entry: InboxEntrySummary;
}

export const INBOX_SUBJECT = {
  task: (id: string): string => `task:${id}`,
  chat: (id: string): string => `chat:${id}`,
  notice: (id: string): string => `notice:${id}`,
} as const;

export interface InboxReaderPort {
  // The open entries about these subjects, or all of them.
  openAbout(
    scope: InboxScope,
    subjects: InboxSubjects | null,
  ): Promise<OpenInboxEntry[]>;

  open(scope: InboxScope): Promise<InboxEntrySummary[]>;

  resolved(
    scope: InboxScope,
    page: PageRequest,
  ): Promise<Page<InboxEntrySummary>>;

  item(scope: InboxScope, itemId: string): Promise<InboxItemView | null>;

  notice(
    scope: InboxScope,
    noticeId: string,
  ): Promise<InboxNoticeSummary | null>;

  // The open entry that holds the item, or null when none in this inbox does.
  openWith(
    scope: InboxScope,
    item: { readonly kind: 'task' | 'notice'; readonly id: string },
  ): Promise<InboxEntrySummary | null>;
}
