import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { PassOnTasksOfDeletedAgent } from '@work/application/events/handlers/pass-on-tasks-of-deleted-agent.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { LINE } from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-31T08:00:00Z');
const MILO = AgentId.of('agent_milo');

const milosTask = (id: string): Task =>
  Task.add({
    line: LINE,
    at: LINE.backlog.id,
    title: TaskTitle.of('Fix the login'),
    rank: TaskRank.of('i'),
    now: NOW,
    newId: () => id,
  }).followedForLine(SpeakingAgent.of({ id: MILO.value, name: 'Milo' }));

describe('the tasks of a deleted agent', () => {
  it('go on although one of them cannot, which is tried again', async () => {
    const saved: Task[] = [];
    const passing = new PassOnTasksOfDeletedAgent(
      {
        openOf: async () =>
          ['broken', 'whole'].map((id) => ({
            id: TaskId.of(id),
            forLine: true,
            asksItsAgent: false,
          })),
      },
      {
        find: async (id) => {
          if (id.value === 'broken') {
            throw new Error('cannot be read');
          }

          return milosTask(id.value);
        },
        save: async (task) => {
          saved.push(task);
        },
      },
      partial<LineMapsPort>({ findByStation: async () => LINE }),
      { defaultOf: async () => null },
      { inTransaction: (work) => work() },
      { now: () => NOW, sleep: async () => {} },
    );

    await expect(passing.passOn(MILO)).rejects.toMatchObject({
      errors: [new Error('cannot be read')],
    });
    expect(saved.map(({ id, follower }) => [id.value, follower])).toEqual([
      ['whole', null],
    ]);
  });
});
