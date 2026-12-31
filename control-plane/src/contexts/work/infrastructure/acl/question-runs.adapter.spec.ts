import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { viewKeyOf } from '@work/application/services/question-key';
import { tracesOver } from '@work/application/services/run-traces.fake-spec';
import {
  aChatDispatch,
  dispatchesOf,
} from '@work/application/services/run-works.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  askingApproval,
  LINE,
  PEOPLE,
  RANK,
  START,
  stationAt,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { QuestionRuns } from '@work/infrastructure/acl/question-runs.adapter';
import { describe, expect, it } from 'vitest';

const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });

const BUILDING = RunId.of('run_1');

const VIEWING = RunId.of('run_2');

const requested = askingApproval(
  Task.add({
    line: LINE,
    at: stationAt('implementation').id,
    title: TaskTitle.of('Fix the login'),
    rank: RANK,
    createdBy: PEOPLE.leon,
    now: START,
    newId: () => 'task_1',
  })
    .followedForLine(JUNO)
    .assignRun(BUILDING, LINE),
  BUILDING,
  null,
  START,
);

const request = present(requested.pendingAsk).position;

const KEY = viewKeyOf(requested.id, request);

const said = (words: string, voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of(words),
  at: START,
  voice,
});

const STATES = {
  open: requested,
  viewed: requested.viewedByAgent(
    said('Approve it.', Voice.agent(JUNO)),
    request,
  ),
  decided: requested.closeConversation(
    said('Not needed.', Voice.person(PEOPLE.maya)),
  ),
};

const woken = Chat.openThread({
  id: ChatId.of('wake_1'),
  workspaceId: LINE.workspaceId,
  teamId: TEAM_ID,
  agent: JUNO.id,
  question: TaskQuestion.of(requested.id, request),
  title: ChatTitle.of('Fix the login'),
  now: START,
})
  .woken(
    ChatWakeUp.of({
      reference: 'wake_1',
      trust: 'internal',
      causes: [
        {
          kind: 'view-asked',
          key: KEY,
          subject: 'Fix the login',
          instruction: null,
          late: false,
          happened: null,
        },
      ],
    }),
    START,
  )
  .assignRun(
    VIEWING,
    START,
    ChatSetup.of({
      harness: HarnessId.of('claude-code'),
      model: null,
      effort: null,
      repositories: [],
    }),
  );

const lookAt = (task: Task) => {
  const traces = tracesOver(
    new InMemoryEffects(),
    dispatchesOf(aChatDispatch(VIEWING, woken.id)),
    { find: async () => woken },
  );
  const runs = new QuestionRuns(
    partial<TaskRepository>({ find: async () => task }),
    traces,
  );

  return {
    traces,
    isStuck: () => runs.isStuck(JUNO.id, VIEWING, [KEY]),
  };
};

describe('QuestionRuns', () => {
  it.each(['open', 'viewed', 'decided'] as const)(
    'counts the run for a view as stuck while the request is %s, unless it did something',
    async (state) => {
      const { traces, isStuck } = lookAt(STATES[state]);

      expect(await isStuck()).toBe(true);

      await traces.mark(VIEWING, 'push');

      expect(await isStuck()).toBe(false);
    },
  );

  it('counts its view as nothing that the run left behind, but its other words', async () => {
    const view = lookAt(requested);
    const other = lookAt(requested);

    await view.traces.markReply(VIEWING, requested, 'pass-on');
    await other.traces.markReply(VIEWING, requested, 'take-over');

    expect(await view.isStuck()).toBe(true);
    expect(await other.isStuck()).toBe(false);
  });
});
