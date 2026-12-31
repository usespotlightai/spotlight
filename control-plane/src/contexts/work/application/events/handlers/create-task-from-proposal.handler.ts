import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { ProposedTasksPort } from '@work/application/ports/proposed-tasks.port';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import type { AttachmentCopies } from '@work/application/services/attachment-copies';
import { blockersOf } from '@work/application/services/blockers';
import type { CreateTask } from '@work/application/services/create-task';
import { requestedBase } from '@work/application/services/requested-base';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import type { TaskOpened } from '@work/domain/events/task-opened.event';
import { DispatchVersionConflictError } from '@work/domain/exceptions/dispatch-version-conflict.error';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { ProposalAlreadyOpenedError } from '@work/domain/exceptions/proposal-already-opened.error';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Blocking } from '@work/domain/services/blocking';
import { Placement } from '@work/domain/services/placement';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

const copiedFrom = (origin: ProposalOrigin): string =>
  origin.kind === 'chat'
    ? `${origin.chatId.value}-${origin.position.value}`
    : `${origin.taskId.value}-p${origin.number}`;

const refusedForGood = (error: unknown): error is DomainError =>
  error instanceof DomainError &&
  !(error instanceof TaskVersionConflictError) &&
  !(error instanceof DispatchVersionConflictError);

export interface ProposalAcceptances {
  onProposalAccepted(event: ProposalAccepted): Promise<void>;

  onAcceptanceDeadLetter(event: ProposalAccepted): Promise<void>;

  onTaskOpened(event: TaskOpened): Promise<void>;
}

export class CreateTaskFromProposal implements ProposalAcceptances {
  constructor(
    private readonly chats: ChatRepository,
    private readonly proposalSets: TaskProposalSetRepository,
    private readonly lines: LineMapsPort,
    private readonly placements: TaskPlacementsPort,
    private readonly createTask: CreateTask,
    private readonly copies: AttachmentCopies,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly settings: Pick<
      RepositorySettingsPort,
      'defaultBranchNameOf'
    >,
    private readonly tasks: Pick<TaskRepository, 'blockersAmong'>,
    private readonly transaction: TransactionPort,
    private readonly agents: Pick<AgentsPort, 'find'>,
    private readonly proposedTasks: ProposedTasksPort,
  ) {}

  async onProposalAccepted(event: ProposalAccepted): Promise<void> {
    if (!(await this.stillAccepted(event.origin))) {
      return;
    }

    const line = await this.lines.find(event.placement.lineId);
    const station = line?.stationAt(event.placement.stationId);

    if (!line || !station || !line.workspaceId.equals(event.workspaceId)) {
      await this.reopen(event.origin);
      return;
    }

    const attachments = await this.copies.copy(
      event.workspaceId,
      event.attachments,
      (place) => `${copiedFrom(event.origin)}-task-${place}`,
    );

    const base = await requestedBase(this.settings, line, event.base);
    const proposedBy = await this.proposerOf(event.origin, line);

    try {
      await this.transaction.inTransaction(async () => {
        const blockedBy = Blocking.forNewTask(
          line.workspaceId,
          await blockersOf(
            this.lines,
            await this.tasks.blockersAmong(event.blockedBy),
          ),
        );
        const at = Task.opensAt(line, station.id, blockedBy);

        await this.createTask.create({
          task: Task.add({
            line,
            at,
            blockedBy,
            title: event.title,
            description: event.description,
            base,
            attachments,
            rank: Placement.entering(
              'opened',
              (await this.placements.placementsAt(at)).map((each) => each.rank),
            ),
            createdBy: event.acceptedBy,
            startedByAgent: event.startedByAgent,
            proposedBy,
            proposedIn: event.origin,
            now: this.clock.now(),
            newId: () => this.ids.generate(),
          }),
          line,
        });

        // Last, so that it keeps the chat or the proposals only for a moment.
        await this.assertKeptAccepted(event.origin);
      });
    } catch (error) {
      if (error instanceof ProposalAlreadyOpenedError) {
        return;
      }

      if (!refusedForGood(error)) {
        throw error;
      }

      await this.reopen(event.origin);
    }
  }

  // The last attempt failed, whichever step it was. Open again, a person can accept or dismiss the proposal. An attempt
  // can have stored the task and failed after that: then the proposal still becomes that task.
  async onAcceptanceDeadLetter({ origin }: ProposalAccepted): Promise<void> {
    await this.transaction.inTransaction(async () => {
      // Waits for an attempt that is storing the task right now.
      await this.keepToChange(origin);

      if (!(await this.proposedTasks.hasTaskFrom(origin))) {
        await this.reopen(origin);
      }
    });
  }

  async onTaskOpened(event: TaskOpened): Promise<void> {
    const origin = event.proposedIn;

    if (origin?.kind === 'chat') {
      const chat = await this.chats.find(origin.chatId);

      if (chat) {
        await this.chats.save(
          chat.proposalBecame(origin.position, event.taskId, this.clock.now()),
        );
      }
    }

    if (origin?.kind === 'task') {
      const set = await this.proposalSets.find(origin.taskId);
      const became = set?.proposalBecame(
        origin.number,
        event.taskId,
        this.clock.now(),
      );

      if (became && became !== set) {
        await this.proposalSets.save(became);
      }
    }
  }

  // Nobody, where the agent is gone or could not answer a task of this line, or where text from outside led to the proposal in
  // a private chat. The run of a task is no named agent.
  private async proposerOf(
    origin: ProposalOrigin,
    line: LineMap,
  ): Promise<{
    readonly agent: SpeakingAgent;
    readonly fromOutside: boolean;
  } | null> {
    const proposer =
      origin.kind === 'chat'
        ? (await this.chats.find(origin.chatId))?.proposerAt(origin.position)
        : null;
    const agent = proposer ? await this.agents.find(proposer.agent) : null;

    return proposer && agent?.teamId.equals(line.teamId)
      ? {
          agent: SpeakingAgent.of({ id: agent.id.value, name: agent.name }),
          fromOutside: proposer.fromOutside,
        }
      : null;
  }

  private async stillAccepted(origin: ProposalOrigin): Promise<boolean> {
    if (origin.kind === 'chat') {
      const chat = await this.chats.find(origin.chatId);

      return chat?.proposalAt(origin.position).awaitsTask ?? false;
    }

    const set = await this.proposalSets.find(origin.taskId);

    return set?.entryOf(origin.number).proposal.awaitsTask ?? false;
  }

  // Another attempt can have opened the proposal again since this one began. Then this one must not leave a task.
  private async assertKeptAccepted(origin: ProposalOrigin): Promise<void> {
    const accepted =
      origin.kind === 'chat'
        ? (await this.chats.findUnchanging(origin.chatId))?.proposalAt(
            origin.position,
          ).awaitsTask
        : (await this.proposalSets.findLocked(origin.taskId))?.entryOf(
            origin.number,
          ).proposal.awaitsTask;

    if (accepted !== true) {
      throw new InvalidTaskProposalError('Proposal is no longer accepted.');
    }
  }

  private async keepToChange(origin: ProposalOrigin): Promise<void> {
    await (origin.kind === 'chat'
      ? this.chats.findToChange(origin.chatId)
      : this.proposalSets.findLocked(origin.taskId));
  }

  private async reopen(origin: ProposalOrigin): Promise<void> {
    if (origin.kind === 'chat') {
      const chat = await this.chats.find(origin.chatId);
      const reopened = chat?.recordAcceptanceFailure(
        origin.position,
        this.clock.now(),
      );

      if (reopened && reopened !== chat) {
        await this.chats.save(reopened);
      }

      return;
    }

    const set = await this.proposalSets.find(origin.taskId);
    const reopened = set?.recordAcceptanceFailure(origin.number);

    if (reopened && reopened !== set) {
      await this.proposalSets.save(reopened);
    }
  }
}
