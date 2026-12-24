import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { AgentWouldStartOrStopError } from '@work/domain/exceptions/agent-would-start-or-stop.error';
import { AgentEffects } from '@work/domain/services/agent-effects';
import type { Station } from '@work/domain/value-objects/station.vo';
import { describe, expect, it } from 'vitest';

const PLAIN = partial<Station>({ harness: null });
const AGENT = partial<Station>({ harness: HarnessId.of('claude-code') });

const task = (extra: Partial<Task> = {}) =>
  partial<Task>({
    id: TaskId.of('task_1'),
    running: false,
    awaitingReview: false,
    onHold: false,
    blockedBy: [],
    ...extra,
  });

describe('AgentEffects', () => {
  it('lets a task open at a station with no agent only', () => {
    expect(() => AgentEffects.assertNoneOnAdding(PLAIN)).not.toThrow();
    expect(() => AgentEffects.assertNoneOnAdding(AGENT)).toThrow(
      AgentWouldStartOrStopError,
    );
  });

  it('lets an idle task leave for a station with no agent, or for good', () => {
    expect(() =>
      AgentEffects.assertNoneOnLeaving(task(), [], PLAIN),
    ).not.toThrow();
    expect(() =>
      AgentEffects.assertNoneOnLeaving(task(), [], null),
    ).not.toThrow();
  });

  it.each([
    ['its agent works', task({ running: true }), [], PLAIN],
    ['a run waits for a review', task({ awaitingReview: true }), [], PLAIN],
    ['a person holds it', task({ onHold: true }), [], PLAIN],
    ['an agent works where it goes', task(), [], AGENT],
    [
      'another task waits for it',
      task(),
      [task({ id: TaskId.of('task_2'), blockedBy: [TaskId.of('task_1')] })],
      PLAIN,
    ],
  ])('keeps a task where it is while %s', (_why, leaving, linked, to) => {
    expect(() => AgentEffects.assertNoneOnLeaving(leaving, linked, to)).toThrow(
      AgentWouldStartOrStopError,
    );
  });
});
