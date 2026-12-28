import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { PushAnswer } from '@work/domain/value-objects/push-answer.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-28T09:00:00.000Z');

const after = (ms: number) => new Date(NOW.getTime() + ms);

describe('what the hooks said to a push', () => {
  const answer = PushAnswer.given({
    pushed: {
      runId: RunId.of('run_1'),
      repository: Repository.of('acme/api'),
      update: RefUpdate.of({
        ref: 'refs/heads/fix/queue',
        from: 'a'.repeat(40),
        to: 'b'.repeat(40),
      }),
    },
    taskId: TaskId.of('task_1'),
    denial: null,
    hooks: 'hook_1@1',
    once: false,
    at: NOW,
  });

  it('counts for ten minutes', () => {
    expect(answer.countsFor('hook_1@1', after(10 * 60_000 - 1))).toBe(true);
    expect(answer.countsFor('hook_1@1', after(10 * 60_000))).toBe(false);
  });

  it('no longer counts once a hook was changed, added or deleted', () => {
    expect(answer.countsFor('hook_1@2', NOW)).toBe(false);
    expect(answer.countsFor('hook_1@1 hook_2@1', NOW)).toBe(false);
  });
});
