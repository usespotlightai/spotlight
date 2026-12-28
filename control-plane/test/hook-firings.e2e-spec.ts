import { randomUUID } from 'node:crypto';

import {
  HOOK_FIRING_HISTORY,
  type HookFiringHistoryPort,
} from '@integrations/application/ports/hook-firing-history.port';
import { WorkHookFirings } from '@integrations/application/services/work-hook-firings.service';
import { HookFiring } from '@integrations/domain/aggregates/hook-firing.aggregate';
import { HookFiringVersionConflictError } from '@integrations/domain/exceptions/hook-firing-version-conflict.error';
import {
  HOOK_FIRINGS,
  type HookFiringRepository,
} from '@integrations/domain/repositories/hook-firing.repository';
import { CausalChain } from '@integrations/domain/value-objects/causal-chain.vo';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import { HookEventFacts } from '@integrations/domain/value-objects/hook-event-facts.vo';
import { HookEvent } from '@integrations/domain/value-objects/hook-event.vo';
import { HookFailure } from '@integrations/domain/value-objects/hook-failure.vo';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookMatch } from '@integrations/domain/value-objects/hook-match.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import { Hook } from '@integrations/domain/value-objects/hook.vo';
import { HookFiringWorker } from '@integrations/presentation/workers/hook-firing.worker';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import { openApp } from './support/app';
import * as schema from './support/schema';

const HOOK = Hook.of({
  when: null,
  key: HookKey.of('audit'),
  event: HookEvent.of('task.opened'),
  match: HookMatch.anything(HookEvent.of('task.opened')),
  steps: [
    {
      name: HookStepName.of('tell'),
      kind: 'request',
      url: new URL('https://audit.example.com'),
      headers: [],
      fromNetwork: true,
      placement: RunnerPlacement.anywhere(),
    },
  ],
  signing: 'hmac',
  failure: 'continue',
  timeoutSeconds: 10,
  briefs: false,
});

const OPENED = {
  kind: 'event' as const,
  key: 'task.opened:task_1:triage',
  description: 'task.opened of Fix the queue (triage)',
};

describe('hook firings, stored in the database (e2e)', () => {
  let app: INestApplication;
  let firings: HookFiringRepository;
  let history: HookFiringHistoryPort;
  let db: DrizzleDatabase;
  let hookId: string;

  const NOW = new Date('2126-09-26T10:00:00.000Z');

  const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

  const firing = (occurrence: string, firedAt: Date = NOW): HookFiring =>
    HookFiring.fire({
      id: HookFiringId.of(randomUUID()),
      hookId: HookDefinitionId.of(hookId),
      workspaceId: WorkspaceId.of('workspace_1'),
      teamId: TeamId.of('team_1'),
      taskId: TaskId.of('task_1'),
      run: null,
      stationKey: StationKey.of('triage'),
      on: 'task.opened',
      occurrence: HookOccurrenceKey.of(occurrence),
      firedAt,
      event: HookEventFacts.of({ on: 'task.opened' }),
      matched: true,
      cause: CausalChain.none().append(OPENED),
      link: {
        kind: 'hook',
        key: `hook:${hookId}:${OPENED.key}`,
        description: 'the hook opened',
      },
    });

  const claimNext = async (now: Date): Promise<HookFiring | null> => {
    const due = firstOf(await firings.claimCandidates(now, 20, []));
    const next = due ? await firings.withId(due.id) : null;

    if (!next) {
      return null;
    }

    await firings.save(next.claimed(now));

    return firings.withId(next.id);
  };

  const claimed = async (now: Date = NOW): Promise<HookFiring> => {
    const next = await claimNext(now);

    if (!next) {
      throw new Error('nothing was due');
    }

    return next;
  };

  const stateOf = async (id: HookFiringId) => {
    const row = firstOf(
      await db
        .select()
        .from(schema.hookFiring)
        .where(eq(schema.hookFiring.id, id.value)),
    );

    return row?.state;
  };

  beforeAll(async () => {
    // The app's own worker would work off a firing before the test has made it one that cannot be read.
    app = await openApp((module) =>
      module.overrideProvider(HookFiringWorker).useValue({}),
    );
    firings = app.get<HookFiringRepository>(HOOK_FIRINGS);
    history = app.get<HookFiringHistoryPort>(HOOK_FIRING_HISTORY);
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    hookId = randomUUID();
    await db.insert(schema.hookDefinition).values({
      id: hookId,
      workspaceId: 'workspace_1',
      teamId: `team_${hookId}`,
      key: 'opened',
      on: 'task.opened',
      definition: {},
      tools: [],
      blocks: false,
    });
  });

  afterEach(async () => {
    await db
      .delete(schema.hookFiring)
      .where(eq(schema.hookFiring.hookId, hookId));
    await db
      .delete(schema.hookDefinition)
      .where(eq(schema.hookDefinition.id, hookId));
  });

  it('fires each hook once per occurrence', async () => {
    await expect(firings.add(firing('occurrence_1'))).resolves.toBe(true);
    await expect(firings.add(firing('occurrence_1'))).resolves.toBe(false);
  });

  it('lets only the worker with the lease on a firing write to it', async () => {
    await firings.add(firing('occurrence_2'));
    const first = await claimed();
    const later = at(11 * 60);
    const second = await claimed(later);

    expect(first.id).toEqual(second.id);

    await expect(firings.save(first.worked(later))).rejects.toBeInstanceOf(
      HookFiringVersionConflictError,
    );
    await expect(stateOf(first.id)).resolves.toBe('working');

    await firings.save(second.worked(later));

    await expect(stateOf(first.id)).resolves.toBe('done');
    await expect(firings.withId(first.id)).resolves.toMatchObject({
      attempts: 1,
      progress: { kind: 'done', at: later },
    });
  });

  it('purges finished firings once they are old, and nothing still pending', async () => {
    await firings.add(firing('occurrence_3'));
    await firings.add(firing('occurrence_4'));
    const finished = await claimed();

    await firings.save(finished.worked(NOW));

    const old = (await firings.finishedBefore(at(1), 1_000)).filter((each) =>
      each.id.equals(finished.id),
    );

    expect(old.map((each) => each.id)).toEqual([finished.id]);

    for (const each of old) {
      await firings.remove(each);
    }

    const left = await db
      .select()
      .from(schema.hookFiring)
      .where(eq(schema.hookFiring.hookId, hookId));

    expect(left.map((each) => each.state)).toEqual(['pending']);
  });

  it('stores the chain of causes a firing came from, and hands it on with the firing itself', async () => {
    const fired = firing('occurrence_5');
    await firings.add(fired);

    const next = await claimed();

    expect(next.cause.description).toBe(OPENED.description);
    expect(next.link.key).toBe(`hook:${hookId}:${OPENED.key}`);
    await expect(
      history
        .chainOf(WorkspaceId.of('workspace_1'), fired.id)
        .then((chain) => chain?.description),
    ).resolves.toBe(`${OPENED.description} → the hook opened`);
    await expect(
      history.chainOf(WorkspaceId.of('workspace_2'), fired.id),
    ).resolves.toBeNull();
  });

  it('counts the earlier firings of a hook for the same change in the last ten minutes, never later ones', async () => {
    await firings.add(firing('occurrence_6a', at(-11 * 60)));
    await firings.add(firing('occurrence_6', at(-30)));
    await firings.add(firing('occurrence_7', at(-20)));
    await firings.add(firing('occurrence_8', at(-10)));
    await firings.add(firing('occurrence_8b', at(0)));
    const oldest = await claimed();
    const first = await claimed();
    const second = await claimed();
    const third = await claimed();

    expect(oldest.occurrence.value).toBe('occurrence_6a');
    expect(second.occurrence.value).toBe('occurrence_7');
    await expect(history.recentRepeats(third.repeatsOf)).resolves.toBe(2);
    await expect(history.recentRepeats(first.repeatsOf)).resolves.toBe(0);
  });

  it('stores what kind of failure ended a firing, and a superseded one apart from a failed one', async () => {
    await firings.add(firing('occurrence_9'));
    await firings.add(firing('occurrence_10'));
    const first = await claimed();
    const second = await claimed();

    await firings.save(
      first.failedWith(
        HookFailure.of('rejected', 'was answered 404'),
        NOW,
        false,
      ),
    );
    await firings.save(
      second.failedWith(
        HookFailure.of('rejected', 'was answered 404'),
        NOW,
        true,
      ),
    );

    const ended = await db
      .select()
      .from(schema.hookFiring)
      .where(eq(schema.hookFiring.hookId, hookId));

    expect(
      ended
        .sort((a, b) => a.state.localeCompare(b.state))
        .map((each) => [each.state, each.failure]),
    ).toEqual([
      ['failed', 'rejected'],
      ['superseded', 'superseded'],
    ]);
  });

  it('works off the firings behind one that cannot be read, and leaves that one waiting', async () => {
    const minuteAgo = new Date(Date.now() - 60_000);
    const bad = firing('occurrence_12', minuteAgo);
    const good = firing('occurrence_13', new Date(minuteAgo.getTime() + 1));
    await firings.add(bad);
    await firings.add(good);
    // As a newer version leaves it that knows one more way to fail, and is rolled back or not yet on every server.
    await db
      .update(schema.hookFiring)
      .set({ attempts: 1, failure: 'over-quota', failed: 'sent too much' })
      .where(eq(schema.hookFiring.id, bad.id.value));

    await expect(firings.withId(bad.id)).rejects.toThrow(
      'failed in a way no hook can',
    );

    await app.get(WorkHookFirings).processDue();

    expect(await stateOf(good.id)).toBe('failed');
    expect(await stateOf(bad.id)).toBe('pending');
    await expect(firings.claimCandidates(new Date(), 20, [])).resolves.toEqual([
      { id: bad.id, workspaceId: bad.workspaceId },
    ]);
    await expect(
      firings.claimCandidates(new Date(), 20, [bad.id]),
    ).resolves.toEqual([]);
  });

  it('loads a firing whose event holds numbers that jsonb would write out in 309 digits each', async () => {
    const large = firing('occurrence_14');
    await firings.add(large);

    try {
      // Written out they take 547 MB, more than Node can hold in one text.
      await db
        .update(schema.hookFiring)
        .set({
          event: {
            to: 'review',
            from: 'build',
            numbers: Array.from({ length: 1_760_000 }, () => 1e308),
          },
        })
        .where(eq(schema.hookFiring.id, large.id.value));

      const stored = present(await firings.withId(large.id));
      await expect(
        firings.remove({ id: large.id, version: stored.version + 1 }),
      ).rejects.toThrow(HookFiringVersionConflictError);
      await firings.remove(stored);

      await expect(firings.withId(large.id)).resolves.toBeNull();
      await expect(firings.remove(stored)).rejects.toThrow(
        HookFiringVersionConflictError,
      );
    } finally {
      await db
        .delete(schema.hookFiring)
        .where(eq(schema.hookFiring.id, large.id.value));
    }
  }, 60_000);

  it('keeps a firing waiting until it is due again', async () => {
    await firings.add(firing('occurrence_11'));
    const working = await claimed();

    const waiting = {
      name: HookStepName.of('tell'),
      status: 'waiting' as const,
      call: 'call_1',
      until: at(120),
    };

    await firings.save(working.stepTaken(HOOK, waiting, NOW));

    await expect(claimNext(at(1))).resolves.toBeNull();
    await expect(claimed(at(2))).resolves.toMatchObject({
      id: working.id,
      steps: [waiting],
    });
  });
});
