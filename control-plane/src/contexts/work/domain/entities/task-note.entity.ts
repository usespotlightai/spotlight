import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { unread } from '@work/domain/services/unread';
import type { Anchor } from '@work/domain/value-objects/anchor.vo';
import type {
  Approval,
  ApprovalDecision,
  ApprovalEdits,
  Decided,
} from '@work/domain/value-objects/approval.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { ConnectionAsk } from '@work/domain/value-objects/connection-ask.vo';
import type { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import type { FirstTurn } from '@work/domain/value-objects/first-turn.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { NoteMove } from '@work/domain/value-objects/note-move.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';
import type { Resumption } from '@work/domain/value-objects/resumption.vo';
import type { ReviewComment } from '@work/domain/value-objects/review-comment.vo';
import type { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import type { SpotlightQuestion } from '@work/domain/value-objects/spotlight-question';
import type { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import type { Voice } from '@work/domain/value-objects/voice.vo';

export const TASK_NOTE_KINDS = [
  'asked',
  'passed',
  'answered',
  'message',
  'reopened',
] as const;

export type TaskNoteKind = (typeof TASK_NOTE_KINDS)[number];

export const TASK_NOTE_FORMS = [
  'words',
  'setup',
  'resolved',
  'approval',
  'decision',
  'failure',
  'connection',
  'held',
  'resumed',
  'reported',
  // Between people and a named agent. The line does not get it.
  'agent-talk',
  // A person puts right what an agent answered.
  'correction',
] as const;

/** The forms in which a person tells the line something in their own words. */
export const TELLING_FORMS: readonly TaskNoteForm[] = ['words', 'correction'];

const FOR_THE_AGENT: readonly TaskNoteForm[] = ['held', 'resumed'];

export type TaskNoteForm = (typeof TASK_NOTE_FORMS)[number];

/** A note in its writer's own words: its body without what Spotlight found under it, which the body ends with. */
export const ownWordsOf = (body: string, notice: string | null): string =>
  notice !== null && body.endsWith(`\n\n${notice}`)
    ? body.slice(0, -(notice.length + 2))
    : body;

/** Where nobody said who can have written a note, an integration and a hook speak from outside. */
export const canBeWrittenByAnybody = (note: {
  readonly fromOutside?: boolean | null;
  readonly voice: Voice;
  readonly form?: TaskNoteForm;
  readonly failure?: TaskFailure | null;
}): boolean =>
  note.fromOutside ??
  (note.voice.source !== null ||
    note.form === 'reported' ||
    (note.failure?.hook ?? null) !== null);

export class TaskNote {
  private constructor(
    readonly position: NotePosition,
    readonly station: StationName | null,
    readonly stationId: StationId,
    readonly body: TaskNoteBody,
    readonly at: Date,
    readonly voice: Voice,
    readonly anchor: Anchor | null,
    readonly answeredAt: Date | null,
    readonly kind: TaskNoteKind,
    readonly readAt: Date | null,
    // Null too where Spotlight did not note yet who reads, and where the answer came from an agent, a rule of the line or somebody without an account.
    readonly readBy: UserId | null,
    readonly acknowledgedAt: Date | null,
    readonly form: TaskNoteForm,
    readonly attachments: readonly Attachment[],
    readonly approval: Approval | null,
    readonly failure: TaskFailure | null,
    readonly deferredMove: DeferredMove | null,
    readonly connectionAsk: ConnectionAsk | null,
    readonly resumption: Resumption | null,
    readonly suggestsClosing: boolean,
    readonly move: NoteMove | null,
    /** What Spotlight found under the station's note, as claims its run's commands do not back: the body ends with it, after the note's own words. */
    readonly notice: string | null,
    // The agents that a person tagged in it, the first one named first.
    readonly tagged: readonly SpeakingAgent[],
    // The last note before a person stopped the run that asked this or waited with it. Null when nobody did.
    readonly stoppedAfter: NotePosition | null,
    // Why Spotlight asks this itself. Null where a run or a rule of the line asks, on a failure, and where Spotlight did not note it yet.
    readonly raisedFor: SpotlightQuestion | null,
    // The agent that had the question first. Null where people had it at once, and where Spotlight did not note it yet.
    readonly askedFirst: FirstTurn | null,
    // Whether anybody can have written it.
    readonly isFromOutside: boolean,
    // The request that people decide on and that the agent says here what it thinks of. Null for all other notes.
    readonly viewOn: NotePosition | null,
  ) {}

  static of(input: {
    position: NotePosition;
    station: StationName | null;
    stationId: StationId;
    body: TaskNoteBody;
    at: Date;
    voice: Voice;
    anchor?: Anchor | null;
    answeredAt?: Date | null;
    kind: TaskNoteKind;
    readAt?: Date | null;
    readBy?: UserId | null;
    acknowledgedAt?: Date | null;
    form?: TaskNoteForm;
    attachments?: readonly Attachment[];
    approval?: Approval | null;
    failure?: TaskFailure | null;
    deferredMove?: DeferredMove | null;
    connectionAsk?: ConnectionAsk | null;
    resumption?: Resumption | null;
    suggestsClosing?: boolean;
    move?: NoteMove | null;
    notice?: string | null;
    tagged?: readonly SpeakingAgent[];
    stoppedAfter?: NotePosition | null;
    raisedFor?: SpotlightQuestion | null;
    askedFirst?: FirstTurn | null;
    // Where nobody noted it, what an integration or a hook says counts as from outside.
    fromOutside?: boolean | null;
    viewOn?: NotePosition | null;
  }): TaskNote {
    const form = input.form ?? 'words';
    const carried = {
      approval: input.approval ?? null,
      failure: input.failure ?? null,
      connection: input.connectionAsk ?? null,
      resumed: input.resumption ?? null,
    } as const;

    for (const [payload, value] of Object.entries(carried)) {
      if (value !== null && form !== payload) {
        throw new InconsistentStateError(
          'task note',
          `has form ${form} but carries a ${payload}`,
        );
      }
    }

    if (form === 'failure' && carried.failure === null) {
      throw new InconsistentStateError(
        'task note',
        'has form failure but carries no failure',
      );
    }

    if (form === 'connection' && carried.connection === null) {
      throw new InconsistentStateError(
        'task note',
        'has form connection but carries no connection ask',
      );
    }

    if (form === 'resumed' && carried['resumed'] === null) {
      throw new InconsistentStateError(
        'task note',
        'has form resumed but carries no resume',
      );
    }

    if (form === 'approval' && carried.approval === null) {
      throw new InconsistentStateError(
        'task note',
        'has form approval but carries no approval',
      );
    }

    if (form === 'decision' && input.kind !== 'answered') {
      throw new InconsistentStateError(
        'task note',
        `records a decision on a ${input.kind} note`,
      );
    }

    if (
      form === 'correction' &&
      (!['message', 'answered'].includes(input.kind) || !input.voice.isPerson)
    ) {
      throw new InconsistentStateError(
        'task note',
        'corrects an agent but is not what a person said',
      );
    }

    if (
      form === 'reported' &&
      (input.kind !== 'message' || !input.voice.isStation)
    ) {
      throw new InconsistentStateError(
        'task note',
        'reports for a hook but is not a message of a station',
      );
    }

    if (input.suggestsClosing && input.kind !== 'asked') {
      throw new InconsistentStateError(
        'task note',
        `suggests closing the task on a ${input.kind} note`,
      );
    }

    if (input.stoppedAfter && input.kind !== 'asked') {
      throw new InconsistentStateError(
        'task note',
        `waits for people after a stop on a ${input.kind} note`,
      );
    }

    if (input.raisedFor && input.kind !== 'asked') {
      throw new InconsistentStateError(
        'task note',
        `has a reason to ask on a ${input.kind} note`,
      );
    }

    if (input.askedFirst && input.kind !== 'asked') {
      throw new InconsistentStateError(
        'task note',
        `was put to an agent first on a ${input.kind} note`,
      );
    }

    if (input.deferredMove && input.kind !== 'message') {
      throw new InconsistentStateError(
        'task note',
        `defers a move on a ${input.kind} note`,
      );
    }

    const tagged = input.tagged ?? [];

    if (
      (tagged.length > 0 && form !== 'agent-talk') ||
      (form === 'agent-talk' && input.kind !== 'message')
    ) {
      throw new InconsistentStateError(
        'task note',
        'talks to an agent but is not a message to it',
      );
    }

    if (
      input.viewOn &&
      (form !== 'agent-talk' ||
        input.voice.agent === null ||
        !input.viewOn.isAtOrBefore(input.position) ||
        input.viewOn.equals(input.position))
    ) {
      throw new InconsistentStateError(
        'task note',
        'is a view on a request, but not what an agent says after it',
      );
    }

    const notice = input.notice ?? null;

    if (notice !== null && !input.body.value.endsWith(`\n\n${notice}`)) {
      throw new InconsistentStateError(
        'task note',
        'carries a notice its body does not end with',
      );
    }

    if (input.move && input.kind !== 'passed') {
      throw new InconsistentStateError(
        'task note',
        `records a move on a ${input.kind} note`,
      );
    }

    return new TaskNote(
      input.position,
      input.station,
      input.stationId,
      input.body,
      input.at,
      input.voice,
      input.anchor ?? null,
      input.answeredAt ?? null,
      input.kind,
      input.readAt ?? null,
      input.readBy ?? null,
      input.acknowledgedAt ?? null,
      input.form ?? 'words',
      input.attachments ?? [],
      input.approval ?? null,
      input.failure ?? null,
      input.deferredMove ?? null,
      input.connectionAsk ?? null,
      input.resumption ?? null,
      input.suggestsClosing ?? false,
      input.move ?? null,
      notice,
      tagged,
      input.stoppedAfter ?? null,
      input.raisedFor ?? null,
      input.askedFirst ?? null,
      canBeWrittenByAnybody(input),
      input.viewOn ?? null,
    );
  }

  /** The note in its writer's own words, without what Spotlight found under it. */
  get ownWords(): string {
    return ownWordsOf(this.body.value, this.notice);
  }

  equals(other: TaskNote): boolean {
    return this.position.equals(other.position);
  }

  get unread(): boolean {
    return unread(this);
  }

  /** Its agent does not know it: a person, another tool, or a hook on an event outside a run said it. */
  get isNewsToTheAgent(): boolean {
    return (
      this.isForTheLine && (!this.voice.isStation || this.form === 'reported')
    );
  }

  /** A person of the team said it, here or in another tool, or moved the task with it. Not what the line does about something that a person did. */
  get byAPerson(): boolean {
    return this.move ? this.move.by === 'person' : this.voice.author !== null;
  }

  get isForTheLine(): boolean {
    return this.form !== 'agent-talk';
  }

  get tellsInWords(): boolean {
    return TELLING_FORMS.includes(this.form);
  }

  /** The agent that answered the line with it, instead of a person. */
  get answeredBy(): SpeakingAgent | null {
    return this.kind === 'answered' ? this.voice.agent : null;
  }

  get unacknowledged(): boolean {
    return (
      (this.kind === 'message' ||
        this.kind === 'answered' ||
        FOR_THE_AGENT.includes(this.form)) &&
      this.isNewsToTheAgent &&
      this.acknowledgedAt === null
    );
  }

  get reviewComment(): ReviewComment | null {
    return this.anchor?.reviewComment ?? null;
  }

  get reviewCommentPullRequest(): PullRequestUrl | null {
    return this.anchor?.pullRequest ?? null;
  }

  get open(): boolean {
    return this.reviewComment !== null && this.answeredAt === null;
  }

  answered(at: Date): TaskNote {
    return this.open ? this.with({ answeredAt: at }) : this;
  }

  decided(
    decision: ApprovalDecision,
    decided: Decided,
    edits: ApprovalEdits | null,
  ): TaskNote {
    return this.approval
      ? this.with({ approval: this.approval.decide(decision, decided, edits) })
      : this;
  }

  approvalClaimed(): TaskNote {
    return this.approval
      ? this.with({ approval: this.approval.claimed() })
      : this;
  }

  returnApproval(): TaskNote {
    return this.approval
      ? this.with({ approval: this.approval.returned() })
      : this;
  }

  connectionMet(): TaskNote {
    return this.connectionAsk
      ? this.with({ connectionAsk: this.connectionAsk.fulfilled() })
      : this;
  }

  runStopped(after: NotePosition): TaskNote {
    return this.with({ stoppedAfter: after });
  }

  // Only the first one counts, whoever has it later.
  putTo(turn: FirstTurn): TaskNote {
    return this.askedFirst ? this : this.with({ askedFirst: turn });
  }

  leftToPeople(at: Date): TaskNote {
    return this.askedFirst
      ? this.with({ askedFirst: this.askedFirst.endedAt(at) })
      : this;
  }

  /** Adds what Spotlight says under the note, below what it already found there. */
  withNotice(notice: string): TaskNote {
    return this.with({
      body: TaskNoteBody.of(`${this.body.value}\n\n${notice}`),
      notice: this.notice === null ? notice : `${this.notice}\n\n${notice}`,
    });
  }

  recurred(as: TaskFailure): TaskNote {
    return this.failure
      ? new TaskNote(
          this.position,
          this.station,
          this.stationId,
          this.body,
          this.at,
          this.voice,
          this.anchor,
          this.answeredAt,
          this.kind,
          null,
          null,
          this.acknowledgedAt,
          this.form,
          this.attachments,
          this.approval,
          as,
          this.deferredMove,
          this.connectionAsk,
          this.resumption,
          this.suggestsClosing,
          this.move,
          this.notice,
          this.tagged,
          this.stoppedAfter,
          this.raisedFor,
          this.askedFirst,
          this.isFromOutside,
          this.viewOn,
        )
      : this;
  }

  toldOn(line: LineMap | null): TaskNoteBody {
    const move = this.deferredMove;
    const to = move ? line?.stationAt(move.to) : null;

    return move && to
      ? TaskNoteBody.deferredMove(
          to.name,
          this.body,
          move.lapsesWithOpenPullRequest,
        )
      : this.body;
  }

  acknowledge(at: Date): TaskNote {
    return this.unacknowledged ? this.with({ acknowledgedAt: at }) : this;
  }

  heldForTheAgent(): TaskNote {
    return this.acknowledgedAt === null
      ? this
      : this.with({ acknowledgedAt: null });
  }

  read(at: Date, by: UserId | null): TaskNote {
    return this.unread ? this.with({ readAt: at, readBy: by }) : this;
  }

  unreadAgain(): TaskNote {
    return this.with({ readAt: null, readBy: null });
  }

  private with(part: {
    readAt?: Date | null;
    readBy?: UserId | null;
    acknowledgedAt?: Date | null;
    answeredAt?: Date;
    approval?: Approval;
    connectionAsk?: ConnectionAsk;
    stoppedAfter?: NotePosition;
    askedFirst?: FirstTurn;
    body?: TaskNoteBody;
    notice?: string;
  }): TaskNote {
    return new TaskNote(
      this.position,
      this.station,
      this.stationId,
      part.body ?? this.body,
      this.at,
      this.voice,
      this.anchor,
      part.answeredAt ?? this.answeredAt,
      this.kind,
      part.readAt === undefined ? this.readAt : part.readAt,
      part.readBy === undefined ? this.readBy : part.readBy,
      part.acknowledgedAt === undefined
        ? this.acknowledgedAt
        : part.acknowledgedAt,
      this.form,
      this.attachments,
      part.approval ?? this.approval,
      this.failure,
      this.deferredMove,
      part.connectionAsk ?? this.connectionAsk,
      this.resumption,
      this.suggestsClosing,
      this.move,
      part.notice ?? this.notice,
      this.tagged,
      part.stoppedAfter ?? this.stoppedAfter,
      this.raisedFor,
      part.askedFirst ?? this.askedFirst,
      this.isFromOutside,
      this.viewOn,
    );
  }
}
