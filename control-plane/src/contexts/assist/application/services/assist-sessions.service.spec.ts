import type { AssistOrder } from '@assist/application/ports/assist-sessions.port';
import type {
  AssistRunEnqueueing,
  AssistRunOrder,
  RunsPort,
} from '@assist/application/ports/runs.port';
import { AssistSessions } from '@assist/application/services/assist-sessions.service';
import type { AssistSession } from '@assist/domain/aggregates/assist-session.aggregate';
import { AssistSessionOrdered } from '@assist/domain/events/assist-session-ordered.event';
import { AssistSessionSettled } from '@assist/domain/events/assist-session-settled.event';
import { AssistSessionVersionConflictError } from '@assist/domain/exceptions/assist-session-version-conflict.error';
import type { AssistSessionRepository } from '@assist/domain/repositories/assist-session.repository';
import type { AssistPurpose } from '@assist/domain/value-objects/assist-purpose.vo';
import type { AssistSessionKey } from '@assist/domain/value-objects/assist-session-key.vo';
import { JsonSchemaResultChecks } from '@assist/infrastructure/json/json-schema-result-checks';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-21T10:00:00.000Z');

const ORDER: AssistOrder = {
  workspaceId: 'ws_1',
  purpose: 'replays.change-judge',
  key: 'judging:run_1:1',
  basedOnRun: 'run_1',
  briefing: 'Read .spotlight/assist/diff.patch and submit a score.',
  files: { 'diff.patch': '+ fixed' },
  resultSchema: {
    type: 'object',
    properties: { score: { type: 'number', minimum: 0, maximum: 1 } },
    required: ['score'],
    additionalProperties: false,
  },
};

const WAITING = { status: 'waiting', since: NOW };

class InMemorySessions implements AssistSessionRepository {
  readonly stored = new Map<string, AssistSession>();
  readonly events: DomainEvent[] = [];
  conflicts = 0;
  readonly calls: string[] = [];
  raced: 'none' | 'lost' | 'vanished' = 'none';

  async findOrdered(
    workspaceId: WorkspaceId,
    purpose: AssistPurpose,
    key: AssistSessionKey,
  ) {
    return (
      [...this.stored.values()].find(
        (each) =>
          each.workspaceId.equals(workspaceId) &&
          each.purpose.equals(purpose) &&
          each.key.equals(key),
      ) ?? null
    );
  }

  async findByRun(run: RunId) {
    this.calls.push('findByRun');
    return (
      [...this.stored.values()].find((each) => each.run.equals(run)) ?? null
    );
  }

  async add(session: AssistSession) {
    if (this.raced === 'lost') {
      this.raced = 'none';
      await this.add(session.runQueued({ harness: 'codex', model: null }));
      return false;
    }
    if (
      this.raced === 'vanished' ||
      (await this.findOrdered(
        session.workspaceId,
        session.purpose,
        session.key,
      ))
    ) {
      return false;
    }
    this.stored.set(session.id.value, session);
    this.events.push(...session.pullEvents());
    return true;
  }

  async save(session: AssistSession) {
    this.calls.push('save');
    if (this.conflicts > 0) {
      this.conflicts -= 1;
      throw new AssistSessionVersionConflictError();
    }
    this.stored.set(session.id.value, session);
    this.events.push(...session.pullEvents());
  }

  async unsettledOf(purposes: readonly AssistPurpose[]) {
    this.calls.push('unsettledOf');
    return [...this.stored.values()].filter(
      (each) =>
        purposes.some((purpose) => purpose.equals(each.purpose)) &&
        (each.progress.kind === 'ordered' || each.progress.kind === 'running'),
    );
  }

  async ofWorkspace(workspaceId: WorkspaceId) {
    return [...this.stored.values()].filter((each) =>
      each.workspaceId.equals(workspaceId),
    );
  }

  async remove(session: AssistSession) {
    this.stored.delete(session.id.value);
  }
}

const servicing = ({
  enqueueing = {
    outcome: 'enqueued',
    on: { harness: 'claude-code', model: 'claude-sonnet-4-5' },
  },
  leased = true,
  refusesToCancel = null,
  unstarted = true,
}: {
  enqueueing?: AssistRunEnqueueing;
  leased?: boolean;
  refusesToCancel?: string | null;
  unstarted?: boolean;
} = {}) => {
  const sessions = new InMemorySessions();
  const enqueued: AssistRunOrder[] = [];
  const cancelled: string[] = [];
  const cancelledUnstarted: string[] = [];
  const runs: RunsPort = {
    enqueue: async (order) => {
      enqueued.push(order);
      return enqueueing;
    },
    isLeasedBy: async () => leased,
    workOf: async () => [],
    waitsOf: async () => [],
    cancel: async (run) => {
      if (run.value === refusesToCancel) {
        throw new Error('cancel refused');
      }

      cancelled.push(run.value);
    },
    cancelUnstarted: async (run) => {
      cancelledUnstarted.push(run.value);
      return unstarted;
    },
  };
  let next = 0;

  const service = new AssistSessions(
    sessions,
    runs,
    new JsonSchemaResultChecks(),
    { generate: () => `id_${(next += 1)}` },
    { now: () => NOW, sleep: async () => {} },
  );

  /** Delivers the ordered events the way the outbox hands them to assist's own subscriber. */
  const delivered = async () => {
    for (const event of sessions.events.splice(0)) {
      if (event instanceof AssistSessionOrdered) {
        await service.enqueueRun({
          runId: event.run.value,
          briefing: event.briefing,
          files: event.files,
          runsOn: event.runsOn,
        });
      }
    }
  };

  const ordered = async (order: AssistOrder = ORDER) => {
    const state = await service.request(order);
    await delivered();
    return state;
  };

  return {
    service,
    sessions,
    enqueued,
    cancelled,
    cancelledUnstarted,
    ordered,
  };
};

const submitted = (result: unknown, runId = 'id_2') => ({
  runId,
  runnerId: 'runner_1',
  result,
});

describe('AssistSessions', () => {
  describe('ordering a session', () => {
    it('adds a waiting session for a key it has not seen, and queues no run itself', async () => {
      const { service, sessions, enqueued } = servicing();

      await expect(service.request(ORDER)).resolves.toEqual(WAITING);
      expect(enqueued).toEqual([]);
      expect(sessions.events).toEqual([
        expect.objectContaining({
          kind: 'assist.session-ordered',
          run: RunId.of('id_2'),
          briefing: ORDER.briefing,
        }),
      ]);
    });

    it('queues the run in reaction to the order, based on the given run', async () => {
      const { enqueued, ordered } = servicing();

      await ordered();

      expect(enqueued).toEqual([
        expect.objectContaining({
          run: RunId.of('id_2'),
          basedOn: RunId.of('run_1'),
          briefing: ORDER.briefing,
          files: ORDER.files,
        }),
      ]);
      expect(enqueued[0]?.purpose.value).toBe('replays.change-judge');
      expect(enqueued[0]?.session.value).toBe('id_1');
    });

    it('queues one run however often the same key is asked for or the order is delivered', async () => {
      const { service, enqueued, ordered } = servicing();

      await ordered();
      await ordered();
      await service.enqueueRun({
        runId: 'id_2',
        briefing: '',
        files: {},
        runsOn: null,
      });

      expect(enqueued).toHaveLength(1);
    });

    it('says what became of a session, and orders none under a key it has not seen', async () => {
      const { service, sessions } = servicing();

      await expect(service.stateOf(ORDER)).resolves.toBeNull();
      expect(sessions.stored.size).toBe(0);

      await service.request(ORDER);
      await expect(service.stateOf(ORDER)).resolves.toEqual(WAITING);
      await expect(
        service.stateOf({ ...ORDER, purpose: 'replays.other' }),
      ).resolves.toBeNull();
      expect(sessions.stored.size).toBe(1);
    });

    it('orders a new session under a new key, and under the same key for another purpose', async () => {
      const { enqueued, ordered } = servicing();

      await ordered();
      await ordered({ ...ORDER, key: 'judging:run_1:2' });
      await ordered({ ...ORDER, purpose: 'insights.pair-judge' });

      expect(enqueued).toHaveLength(3);
    });

    it('refuses a purpose not named after the context that orders it', async () => {
      const { service } = servicing();

      await expect(
        service.request({ ...ORDER, purpose: 'judge' }),
      ).rejects.toThrow('needs a purpose named <context>.<name>');
    });

    it('reports the session another order added first under the same key', async () => {
      const { service, sessions } = servicing();
      sessions.raced = 'lost';

      await expect(service.request(ORDER)).resolves.toEqual(WAITING);
      expect(sessions.stored.size).toBe(1);
    });

    it('calls a refused add without a session under its key an inconsistent state', async () => {
      const { service, sessions } = servicing();
      sessions.raced = 'vanished';

      await expect(service.request(ORDER)).rejects.toBeInstanceOf(
        InconsistentStateError,
      );
    });

    it('fails, and queues nothing for, a session ordered before sessions named what they run on, that pinned only a model', async () => {
      const { service, enqueued } = servicing();

      await service.request(ORDER);
      await service.enqueueRun({
        runId: 'id_2',
        briefing: '',
        files: {},
        runsOn: null,
        pinnedModelsOnly: true,
      });

      expect(enqueued).toEqual([]);
      await expect(service.request(ORDER)).resolves.toMatchObject({
        status: 'failed',
        reason: 'run-failed',
      });
    });

    it.each([
      [{ outcome: 'no-harness' }, 'no-harness'],
      [{ outcome: 'base-run-elsewhere' }, 'base-run-elsewhere'],
      [{ outcome: 'refused' }, 'run-refused'],
    ] as const)(
      'fails a session whose run cannot be queued (%o)',
      async (enqueueing, reason) => {
        const { sessions, ordered, service } = servicing({ enqueueing });

        await ordered();

        await expect(service.request(ORDER)).resolves.toEqual({
          status: 'failed',
          reason,
          usage: null,
        });
        expect(sessions.events).toEqual([
          expect.objectContaining({
            kind: 'assist.session-settled',
            outcome: 'failed',
          }),
        ]);
      },
    );
  });

  describe('taking a result', () => {
    it('accepts a result that fits the schema it was ordered with', async () => {
      const { service, ordered } = servicing();
      await ordered();

      await expect(service.submit(submitted({ score: 0.8 }))).resolves.toEqual({
        outcome: 'accepted',
      });
    });

    it('reports the result once its run has ended, with its usage and the model it ran', async () => {
      const { service, sessions, ordered } = servicing();
      const usage = {
        inputTokens: 900,
        outputTokens: 100,
        cost: { amount: 0.1, currency: 'USD' },
      };
      await ordered();
      await service.submit(submitted({ score: 0.8 }));

      await expect(service.request(ORDER)).resolves.toEqual(WAITING);

      await service.usageRecorded({ runId: 'id_2', call: usage });
      await service.runEnded({ runId: 'id_2', failed: false, endedAt: NOW });

      await expect(service.request(ORDER)).resolves.toEqual({
        status: 'submitted',
        result: { score: 0.8 },
        usage,
        model: 'claude-code/claude-sonnet-4-5',
      });
      expect(
        sessions.events.filter((each) => each instanceof AssistSessionSettled),
      ).toEqual([expect.objectContaining({ outcome: 'submitted' })]);
    });

    it('names each problem of a result that does not fit, and keeps waiting for one', async () => {
      const { service, ordered } = servicing();
      await ordered();

      const refused = await service.submit(submitted({ score: 2 }));

      expect(refused.outcome).toBe('invalid');
      expect(
        refused.outcome === 'invalid'
          ? refused.problems.map((each) => each.field.rendered)
          : [],
      ).toEqual(['score']);
      await expect(service.submit(submitted({ score: 0.2 }))).resolves.toEqual({
        outcome: 'accepted',
      });
    });

    it('takes no result before its run is queued', async () => {
      const { service } = servicing();
      await service.request(ORDER);

      await expect(service.submit(submitted({ score: 0.8 }))).resolves.toEqual({
        outcome: 'not-accepted',
      });
    });

    it('takes no second result', async () => {
      const { service, ordered } = servicing();
      await ordered();
      await service.submit(submitted({ score: 0.8 }));

      await expect(service.submit(submitted({ score: 0.1 }))).resolves.toEqual({
        outcome: 'not-accepted',
      });
    });

    it('answers a result it accepted already as accepted again, so that a runner may send it again', async () => {
      const { service, sessions, ordered } = servicing();
      await ordered();
      await service.submit(submitted({ score: 0.8 }));
      const settled = sessions.events.length;

      await expect(service.submit(submitted({ score: 0.8 }))).resolves.toEqual({
        outcome: 'accepted',
      });
      expect(sessions.events).toHaveLength(settled);
    });

    it('takes no result once the session failed, not even one it might have accepted', async () => {
      const { service, ordered } = servicing();
      await ordered();
      await service.runEnded({ runId: 'id_2', failed: true, endedAt: NOW });

      await expect(service.submit(submitted({ score: 0.8 }))).resolves.toEqual({
        outcome: 'not-accepted',
      });
    });

    it('takes no result from a run that is no assist session', async () => {
      const { service, ordered } = servicing();
      await ordered();

      await expect(
        service.submit(submitted({ score: 0.8 }, 'run_9')),
      ).resolves.toEqual({ outcome: 'not-an-assist-run' });
    });

    it('takes no result from a runner that does not lease the run', async () => {
      const { service, ordered } = servicing({ leased: false });
      await ordered();

      await expect(service.submit(submitted({ score: 0.8 }))).resolves.toEqual({
        outcome: 'not-leased',
      });
    });

    it('tries again when the session changed while it took the result', async () => {
      const { service, sessions, ordered } = servicing();
      await ordered();
      sessions.conflicts = 1;

      await expect(service.submit(submitted({ score: 0.8 }))).resolves.toEqual({
        outcome: 'accepted',
      });
    });
  });

  describe('when the run ends', () => {
    it('fails a session whose run ended without a result', async () => {
      const { service, ordered } = servicing();
      await ordered();

      await service.runEnded({ runId: 'id_2', failed: false, endedAt: NOW });

      await expect(service.request(ORDER)).resolves.toEqual({
        status: 'failed',
        reason: 'no-result',
        usage: null,
      });
    });

    it('fails a session whose run failed', async () => {
      const { service, ordered } = servicing();
      await ordered();

      await service.runEnded({ runId: 'id_2', failed: true, endedAt: NOW });

      await expect(service.request(ORDER)).resolves.toEqual({
        status: 'failed',
        reason: 'run-failed',
        usage: null,
      });
    });

    it('ignores a run that is no assist session', async () => {
      const { service, sessions } = servicing();

      await service.runEnded({ runId: 'run_9', failed: true, endedAt: NOW });

      expect(sessions.stored.size).toBe(0);
    });
  });

  describe('retiring purposes no context orders any more', () => {
    it('reads its sessions once and does nothing more when none is unsettled', async () => {
      const { service, sessions, cancelled, ordered } = servicing();
      await ordered();
      sessions.calls.length = 0;

      await service.retire(['insights.judge', 'insights.claims']);

      expect(sessions.calls).toEqual(['unsettledOf']);
      expect(cancelled).toEqual([]);
    });

    it('fails their unsettled sessions and cancels their runs, and leaves other sessions and settled ones alone', async () => {
      const { service, sessions, cancelled, ordered } = servicing();
      await ordered({ ...ORDER, purpose: 'insights.judge', key: 'running' });
      await service.request({
        ...ORDER,
        purpose: 'insights.claims',
        key: 'ordered',
      });
      await ordered({ ...ORDER, purpose: 'insights.judge', key: 'settled' });
      await service.runEnded({ runId: 'id_6', failed: true, endedAt: NOW });
      await ordered();
      sessions.conflicts = 1;

      await service.retire(['insights.judge', 'insights.claims']);

      expect(
        [...sessions.stored.values()].map((each) => [
          each.key.value,
          each.progress,
        ]),
      ).toEqual([
        ['running', { kind: 'failed', reason: 'no-result', settledAt: NOW }],
        ['ordered', { kind: 'failed', reason: 'no-result', settledAt: NOW }],
        ['settled', { kind: 'failed', reason: 'run-failed', settledAt: NOW }],
        [ORDER.key, expect.objectContaining({ kind: 'running' })],
      ]);
      expect(cancelled).toEqual(['id_2', 'id_4']);
    });

    it('carries on past a session it cannot retire and returns that failure', async () => {
      const { service, cancelled, ordered } = servicing({
        refusesToCancel: 'id_2',
      });
      await ordered({ ...ORDER, purpose: 'insights.judge', key: 'first' });
      await ordered({ ...ORDER, purpose: 'insights.judge', key: 'second' });

      const failures = await service.retire(['insights.judge']);

      expect(failures.map((each) => each.run.value)).toEqual(['id_2']);
      expect(cancelled).toEqual(['id_4']);
    });
  });

  describe('withdrawing a session', () => {
    it.each([
      { unstarted: true, queued: true, says: 'withdrawn' },
      { unstarted: true, queued: false, says: 'withdrawn' },
      { unstarted: false, queued: true, says: 'under-way' },
      { unstarted: false, queued: false, says: 'not-queued-yet' },
    ])(
      'cancels its run while no runner took it: $says where the run was cancelled: $unstarted, and queued: $queued',
      async ({ unstarted, queued, says }) => {
        const { service, sessions, cancelledUnstarted, ordered } = servicing({
          unstarted,
        });
        await (queued ? ordered() : service.request(ORDER));
        const before = [...sessions.stored.values()];

        await expect(service.withdraw(ORDER)).resolves.toBe(says);
        expect(cancelledUnstarted).toEqual(['id_2']);
        // The end of its run fails it, as any other.
        expect([...sessions.stored.values()]).toEqual(before);
      },
    );

    it('has nothing to cancel for a session never ordered or one that failed', async () => {
      const { service, cancelledUnstarted, ordered } = servicing();

      await expect(service.withdraw(ORDER)).resolves.toBe('withdrawn');

      await ordered();
      await service.runEnded({ runId: 'id_2', failed: true, endedAt: NOW });

      await expect(service.withdraw(ORDER)).resolves.toBe('withdrawn');
      await expect(
        service.withdraw({ ...ORDER, workspaceId: 'ws_2' }),
      ).resolves.toBe('withdrawn');
      expect(cancelledUnstarted).toEqual([]);
    });

    it('leaves a session whose result came as it is', async () => {
      const { service, cancelledUnstarted, ordered } = servicing();
      await ordered();
      await service.submit(submitted({ score: 0.5 }));

      await expect(service.withdraw(ORDER)).resolves.toBe('under-way');
      expect(cancelledUnstarted).toEqual([]);
    });
  });

  describe('deleting a workspace', () => {
    it('removes the sessions of the deleted workspace and keeps the others', async () => {
      const { service, sessions, ordered } = servicing();
      await ordered();
      await ordered({ ...ORDER, workspaceId: 'ws_2' });

      await service.workspaceDeleted('ws_1');

      expect(
        [...sessions.stored.values()].map((each) => each.workspaceId.value),
      ).toEqual(['ws_2']);
    });

    it('orders a new session under a key the deleted workspace used', async () => {
      const { service, enqueued, ordered } = servicing();
      await ordered();

      await service.workspaceDeleted('ws_1');
      await ordered();

      expect(enqueued).toHaveLength(2);
    });
  });
});
