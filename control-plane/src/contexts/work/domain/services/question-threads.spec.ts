import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { QuestionThreads } from '@work/domain/services/question-threads';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { describe, expect, it } from 'vitest';

const JUNO = AgentId.of('agent_juno');
const MILO = AgentId.of('agent_milo');

const limitsOf = (
  followerOnlyAnswers: boolean,
  hasReadTextFromOutside: boolean,
  agent = JUNO,
  givesAView = false,
) =>
  QuestionThreads.limitsFor({
    agent,
    task: {
      follower: SpeakingAgent.of({ id: JUNO.value, name: 'Juno' }),
      followerOnlyAnswers,
    },
    main: { hasReadTextFromOutside },
    trust: 'internal',
    givesAView,
  });

describe('QuestionThreads', () => {
  it.each([
    [false, false, 'internal', false],
    [false, true, 'external', false],
    [true, false, 'external', true],
    [true, true, 'external', false],
  ] as const)(
    'takes the stricter limit of the task and of the main chat: %s, %s',
    (taskFromOutside, mainIsLimited, trust, onlyAnswers) => {
      expect(limitsOf(taskFromOutside, mainIsLimited)).toEqual({
        trust,
        onlyAnswers,
        taskFromOutside,
      });
    },
  );

  it.each([
    [false, false, 'internal', false],
    [false, true, 'external', true],
    [true, false, 'external', true],
    [true, true, 'external', true],
  ] as const)(
    'lets a view reach people, whatever the task and the main chat heard from outside: %s, %s',
    (taskFromOutside, mainIsLimited, trust, onlyAnswers) => {
      expect(limitsOf(taskFromOutside, mainIsLimited, JUNO, true)).toEqual({
        trust,
        onlyAnswers,
        taskFromOutside,
      });
    },
  );

  it('opens none for an agent that does not look after the task', () => {
    expect(limitsOf(false, false, MILO)).toBeNull();
    expect(
      QuestionThreads.limitsFor({
        agent: JUNO,
        task: null,
        main: null,
        trust: 'internal',
        givesAView: false,
      }),
    ).toBeNull();
  });
});
