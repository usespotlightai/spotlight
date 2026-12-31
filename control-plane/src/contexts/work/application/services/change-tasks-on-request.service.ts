import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ChatRefused } from '@work/application/rendering/chat-refused';
import type { HandMoving } from '@work/application/services/hand-moving.service';
import { holdStartOf } from '@work/application/services/hold-start';
import type { LineResuming } from '@work/application/services/line-resuming.service';
import { nameOf } from '@work/application/services/person-name';
import type { TakeTurn } from '@work/application/services/take-turn.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { ChatMessage } from '@work/domain/entities/chat-message.entity';
import { InvalidToolInputError } from '@work/domain/exceptions/invalid-tool-input.error';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { CHANGE_TASK } from '@work/domain/value-objects/built-in-tools';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import type { RequestedChange } from '@work/domain/value-objects/requested-change';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import type { Station } from '@work/domain/value-objects/station.vo';

export interface ChangeRequest {
  readonly chatId: ChatId;
  readonly runId: RunId;
  readonly agentId: AgentId;
  readonly task: TaskId;
  readonly change: RequestedChange;
  // Where it goes, by its key.
  readonly station: string | null;
  // The message in which a person asks for it.
  readonly message: MessagePosition;
}

// Changes a task for a named agent, as the person whose message tells it to and with no more rights than they have.
export class ChangeTasksOnRequest {
  constructor(
    private readonly chats: Pick<ChatRepository, 'find' | 'mainOf'>,
    private readonly agents: Pick<AgentsPort, 'find'>,
    private readonly people: PersonReaderPort,
    private readonly tasks: Pick<TaskRepository, 'findToChange' | 'save'>,
    private readonly lines: Pick<LineMapsPort, 'findByStation'>,
    private readonly access: Pick<WorkAccess, 'standingOn' | 'membersOf'>,
    private readonly moving: Pick<HandMoving, 'moved'>,
    private readonly resuming: Pick<LineResuming, 'resumed'>,
    private readonly runs: Pick<RunsPort, 'requestStop'>,
    private readonly turns: Pick<TakeTurn, 'take'>,
    private readonly facts: Pick<RunFactsPort, 'of'>,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async change(request: ChangeRequest): Promise<void> {
    const asker = await this.askerOf(request);
    const ended = await this.transaction.inTransaction(() =>
      this.changed(request, asker),
    );

    if (ended) {
      await this.turns.take(ended.run, ended.turn);
    }
  }

  private async askerOf({
    chatId,
    runId,
    message,
    change,
  }: ChangeRequest): Promise<UserId> {
    const chat = await this.chats.find(chatId);

    if (!chat) {
      throw new UnknownChatError(chatId.value);
    }

    const asked = chat.changeAskedIn(
      message,
      runId,
      change,
      await this.startOf(chat),
    );

    if (asked.kind !== 'asked') {
      throw new InvalidToolInputError(
        CHANGE_TASK.value,
        ChatRefused.text(asked),
      );
    }

    return asked.by;
  }

  // The message of the main chat that a person started the thread from.
  private async startOf({
    scope: { agent, startedFrom },
  }: Chat): Promise<ChatMessage | null> {
    const main = agent && startedFrom ? await this.chats.mainOf(agent) : null;

    return main && startedFrom
      ? (firstOf(main.messagesAt([startedFrom])) ?? null)
      : null;
  }

  // The turn that its stop ended already. It is routed once the stop is stored.
  private async changed(
    request: ChangeRequest,
    asker: UserId,
  ): Promise<{ readonly run: RunId; readonly turn: number } | null> {
    const agent = await this.agents.find(request.agentId);
    const task = await this.tasks.findToChange(request.task);
    const line = task ? await this.lines.findByStation(task.stationId) : null;
    const unknown = () => new UnknownTaskError(request.task.value);

    if (!agent || !task || !line?.teamId.equals(agent.teamId)) {
      throw unknown();
    }

    const team = await this.access.standingOn(line.teamId, asker);

    team.assertActsOnTasks(unknown);

    const to = this.destinationOf(request, task, line);
    const at = this.clock.now();
    const told = task.changesOnRequest(
      request.change,
      {
        asker: await nameOf(this.people, asker),
        agent: SpeakingAgent.of({ id: agent.id.value, name: agent.name }),
      },
      { line, to, at, isStopping: await this.isStopping(task) },
    );

    switch (request.change) {
      case 'stop':
        await this.tasks.save(told);

        return this.stopped(told);

      case 'hold':
        await this.tasks.save(
          told.holdFor(
            {
              ...(await holdStartOf(
                { ids: this.ids, facts: this.facts, access: this.access },
                told,
                line,
                at,
              )),
              by: asker,
            },
            team,
          ),
        );

        return null;

      case 'resume':
        await this.tasks.save(
          await this.resuming.resumed(told, line, {
            by: asker,
            next: 'continue',
            to: null,
            verdict: null,
            summary: null,
            endingTurn: null,
          }),
        );

        return null;

      case 'move':
      case 'close':
        await this.tasks.save(
          await this.moving.moved(told, line, to, { mover: asker }),
        );

        return null;
    }
  }

  private async stopped({
    currentRunId: run,
  }: Task): Promise<{ readonly run: RunId; readonly turn: number } | null> {
    if (!run) {
      return null;
    }

    const { pendingTurn: turn } = await this.runs.requestStop(run);

    return turn === null ? null : { run, turn };
  }

  // Also when it ended already and the task did not hear of it yet.
  private async isStopping({ currentRunId: run }: Task): Promise<boolean> {
    return (
      run !== null &&
      (await this.facts.of([run])).some(
        (each) => each.stopRequested || each.stopped,
      )
    );
  }

  private destinationOf(
    { change, station }: ChangeRequest,
    task: Task,
    line: LineMap,
  ): Station {
    if (change === 'close') {
      return line.completed;
    }

    const key = change === 'move' ? station : null;
    const to =
      change === 'move'
        ? line.stations.find((each) => each.key.value === key)
        : line.stationAt(task.stationId);

    if (!to) {
      throw new InvalidToolInputError(
        CHANGE_TASK.value,
        `needs --station to be one of ${line.stations.map((each) => each.key.value).join(', ')}`,
      );
    }

    return to;
  }
}
