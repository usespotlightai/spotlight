import { itemAt } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import {
  actingAs,
  LINE,
  PEOPLE,
  START,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });
const GOAL = GoalId.of('goal_1');
const WORKS = present(LINE.stations.find((each) => each.harness));

const forGoal = (): Task => {
  const task = Task.add({
    line: LINE,
    at: WORKS.id,
    title: TaskTitle.of('Limit the gateway'),
    rank: TaskRank.of('i'),
    startedByAgent: AgentStart.forGoal(JUNO, GOAL, PEOPLE.leon),
    proposedIn: ProposalOrigin.inChat({
      chatId: ChatId.of('chat_1'),
      position: MessagePosition.of(0),
    }),
    now: START,
    newId: () => 'task_1',
  });
  task.pullEvents();

  return task;
};

const said = (words: string, voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of(words),
  at: START,
  voice,
});

const steering = said('Count by key, not by address.', Voice.agent(JUNO));

describe('A task for a goal', () => {
  it('works on with what its agent tells it, without being asked', () => {
    const told = forGoal().steeredByAgent(GOAL, steering);

    expect(itemAt(told.notes, told.notes.length - 1)?.body.value).toBe(
      'Count by key, not by address.',
    );
    expect(told.wantsRun(LINE)).toBe(true);
  });

  it('is steered only for its own goal', () => {
    expect(() =>
      forGoal().steeredByAgent(GoalId.of('goal_2'), steering),
    ).toThrow('is not for this goal');
  });

  it('takes an answer, not steering, while it asks something', () => {
    const asking = forGoal().askedAbout(
      said('Which table?', Voice.station()),
      null,
    );

    expect(() => asking.steeredByAgent(GOAL, steering)).toThrow('answer-task');
  });

  it('is cancelled by its agent while nobody else has touched it', () => {
    const ended = forGoal()
      .cancelledByAgent(GOAL, LINE, START)
      .pullEvents()
      .find((each) => each instanceof TaskEndingReported);

    expect(ended?.ending).toMatchObject({ state: 'deleted', by: null });
  });

  it('is only for a person to delete once a person wrote on it, or it has a pull request', () => {
    const written = forGoal().receiveMessage(
      null,
      said('Mind the free plan.', Voice.person(PEOPLE.maya)),
      null,
      actingAs(PEOPLE.maya),
    );
    const opened = forGoal()
      .assignRun(RunId.of('run_1'), LINE)
      .recordPullRequest(
        RunId.of('run_1'),
        PullRequestUrl.of('https://github.com/acme/api/pull/7'),
        START,
        LINE,
      );

    expect(() => written.cancelledByAgent(GOAL, LINE, START)).toThrow(
      'only a person can delete it',
    );
    expect(() => opened.cancelledByAgent(GOAL, LINE, START)).toThrow(
      'only a person can delete it',
    );
  });
});
