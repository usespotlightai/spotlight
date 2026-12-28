import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { ProcessedEventsPort } from '@work/application/ports/processed-events.port';
import type { TaskLineRunsPort } from '@work/application/ports/task-line-runs.port';
import type { AgentTags } from '@work/application/services/agent-tags.service';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import type { DraftSending } from '@work/application/services/draft-sending.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import { messageKey } from '@work/application/services/message-key';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { HoldStart, Task } from '@work/domain/aggregates/task.aggregate';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { runSentBackAt } from '@work/domain/services/run-sent-back';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import { DraftGeneration } from '@work/domain/value-objects/draft-generation.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

export interface MessageTarget {
  readonly taskId: TaskId;
  readonly runId: RunId | null;
  readonly stationId: StationId | null;
  readonly seenAt: StationId | null;
  readonly named: string;
}

export interface OutgoingMessage {
  readonly sentBy: string;
  readonly body: string;
  readonly coAuthors: readonly string[];
  readonly draftGeneration: number | null;
  readonly messageId: string | null;
  readonly after: number | null;
  readonly attachments: readonly Attachment[];
  // It puts right what an agent answered.
  readonly corrects?: boolean;
}

export class MessageSending {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
    private readonly dispatch: TaskDispatching,
    private readonly clock: ClockPort,
    private readonly files: FilesLoader,
    private readonly access: WorkAccess,
    private readonly drafts: DraftSending,
    private readonly facts: RunFactsPort,
    private readonly ids: IdGeneratorPort,
    private readonly runs: TaskLineRunsPort,
    private readonly processed: ProcessedEventsPort,
    private readonly tags: AgentTags,
  ) {}

  async send(
    message: OutgoingMessage,
    target: MessageTarget,
  ): Promise<DraftGeneration | null> {
    const sentBy = UserId.of(message.sentBy);
    const task = await this.tasks.find(target.taskId);
    const line = task ? await this.lines.findByStation(task.stationId) : null;

    if (!task || !line) {
      throw new UnknownTaskError(target.named);
    }

    const sender = {
      person: sentBy,
      team: await this.access.standingOn(line.teamId, sentBy),
    };

    if (!sender.team.seesTasks) {
      throw new UnknownTaskError(target.named);
    }

    const at = this.clock.now();

    if (
      message.messageId !== null &&
      !(await this.processed.markProcessed(
        task.workspaceId,
        messageKey(message.sentBy, message.messageId),
        at,
      ))
    ) {
      return null;
    }

    if (message.after !== null) {
      task.assertNothingNewSince(message.after, sentBy);
    }

    if (target.seenAt !== null) {
      task.assertStillAt(target.seenAt);
    }

    const coAuthors = await this.drafts.coAuthors(
      task.id,
      line.teamId,
      message.coAuthors,
    );
    const sent = DraftGeneration.sentAs(message.draftGeneration);
    const { stationId } = target;

    const newNote = {
      line,
      body: TaskNoteBody.fromInput(message.body, message.attachments),
      at,
      voice: Voice.person(sentBy, coAuthors),
      attachments: message.attachments,
    };
    const drafted = task.sendDraft(sent);
    const aside = message.corrects
      ? drafted.corrected(
          newNote,
          sender,
          (await this.access.membersOf(line.teamId)) ?? TeamMembers.of([]),
        )
      : await this.tags.tagged(drafted, line, newNote, sender);

    if (aside) {
      return this.saved(aside, line, message, sent);
    }

    const holds = drafted.holdsOnMessage(
      target.runId,
      newNote.voice,
      stationId,
      line,
    );

    if (message.after !== null) {
      drafted.assertStopsNothing(holds);
    }

    const received = holds
      ? drafted.heldOnMessage(
          target.runId,
          await this.holdStart(drafted, line, at),
          newNote,
          stationId,
          sender,
        )
      : drafted.receiveMessage(
          target.runId,
          newNote,
          stationId,
          sender,
          target.runId ? null : await this.sentBackRun(drafted, at),
        );

    return this.saved(received, line, message, sent);
  }

  private async saved(
    task: Task,
    line: LineMap,
    message: OutgoingMessage,
    sent: DraftGeneration | null,
  ): Promise<DraftGeneration | null> {
    await this.tasks.save(await handedToRun(this.dispatch, task, line));
    await this.files.takenIn(task.workspaceId, message.attachments);

    return sent && task.draftGeneration;
  }

  private async sentBackRun(task: Task, at: Date): Promise<RunId | null> {
    if (task.running || task.onHold) {
      return null;
    }

    const runs = await this.runs.endedAt(task.id, task.stationId);

    return runSentBackAt(runs, at)?.runId ?? null;
  }

  private async holdStart(
    task: Task,
    line: LineMap,
    at: Date,
  ): Promise<Omit<HoldStart, 'by'>> {
    const current = task.currentRunId;
    const facts = current ? firstOf(await this.facts.of([current])) : undefined;

    return {
      id: HoldId.of(this.ids.generate()),
      members: (await this.access.membersOf(line.teamId)) ?? TeamMembers.of([]),
      line,
      currentRunStarted: facts?.started ?? false,
      at,
    };
  }
}
