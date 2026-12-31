import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import {
  type PlannedIn,
  QuestionPlaces,
} from '@work/domain/services/question-places';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { describe, expect, it } from 'vitest';

const JUNO = AgentId.of('agent_juno');

describe('QuestionPlaces', () => {
  it.each<[string, PlannedIn, boolean]>([
    ['in no chat', 'no-chat', true],
    ['in a main chat', { scope: ChatScope.main(JUNO) }, true],
    ['in a thread of the team', { scope: ChatScope.thread(JUNO) }, true],
    ['in private with an agent', { scope: ChatScope.private(JUNO) }, false],
    [
      'in private with no agent',
      { scope: ChatScope.rehydrate('private', null) },
      false,
    ],
    ['in a chat that is gone', null, false],
  ])(
    'says whether a question gets a thread when its task was planned %s, and none that the agent took over',
    (_name, planned, getsThread) => {
      const asked = (over: {
        readonly isTakenOver?: boolean;
        readonly inMain?: boolean;
        readonly followerOnlyAnswers?: boolean;
      }) =>
        QuestionPlaces.getsThread({
          task: { followerOnlyAnswers: over.followerOnlyAnswers ?? false },
          turn: { isTakenOver: over.isTakenOver ?? false },
          planned,
          inMain: over.inMain ?? true,
        });

      expect(asked({})).toBe(getsThread);
      expect(asked({ isTakenOver: true })).toBe(false);
      expect(asked({ inMain: false })).toBe(false);
      // Only a thread of its own keeps the agent to answering.
      expect(asked({ followerOnlyAnswers: true, inMain: false })).toBe(true);
      expect(asked({ followerOnlyAnswers: true, isTakenOver: true })).toBe(
        true,
      );
    },
  );
});
