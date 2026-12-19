import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TakeUpAnsweredRun } from '@work/application/events/handlers/take-up-answered-run.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { recordingRuns } from '@work/application/ports/runs.fake-spec';
import {
  NO_TOOL_CHANGE,
  resumingWith,
} from '@work/application/services/resume-task-run.fake-spec';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAnswered } from '@work/domain/events/task-answered.event';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AwaitedTurn } from '@work/domain/value-objects/awaited-turn.vo';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('run_1');
const TASK = TaskId.of('task_1');

const takingUp = (takesUp = true, answeredAt = ANSWERED_AT) => {
  const runs = recordingRuns();
  let now = ASKED_AT;
  const effects = new InMemoryEffects(() => now);
  const dispatches = partial<DispatchRepository>({
    find: async () => null,
  });
  const handler = new TakeUpAnsweredRun(
    partial<TaskRepository>({
      find: async () =>
        partial<Task>({
          takesUp: () => takesUp,
          openedAPullRequest: false,
          stationId: StationId.of('station_1'),
        }),
    }),
    dispatches,
    partial<LineMapsPort>({ findByStation: async () => null }),
    resumingWith(runs, dispatches),
    effects,
    { now: () => answeredAt, sleep: async () => {} },
  );

  return {
    handler,
    runs,
    effects,
    claimAt: (at: Date, effect = OPENING) => {
      now = at;
      return effects.claim(effect);
    },
  };
};

const ASKED_AT = new Date('2026-09-29T09:00:00.000Z');
const BEFORE = new Date(ASKED_AT.getTime() - 60_000);
const AFTER = new Date(ASKED_AT.getTime() + 60_000);
const ANSWERED_AT = new Date(ASKED_AT.getTime() + 3_600_000);

const answered = (turn: AwaitedTurn | null, cutoff: Date | null = null) =>
  new TaskAnswered(TASK, WorkspaceId.of('ws_1'), RUN, turn, cutoff);

const OPENING = {
  scope: 'run:run_1:tool:pull-request',
  key: null,
  request: { title: 'Fix the queue' },
};

describe('TakeUpAnsweredRun', () => {
  it('resumes the turn an answer was to (R7)', async () => {
    const { handler, runs } = takingUp();

    await handler.on(answered(AwaitedTurn.of(RUN, 1)));

    expect(runs.resume).toHaveBeenCalledWith(
      RUN,
      1,
      'answered',
      [],
      NO_TOOL_CHANGE,
      false,
    );
  });

  it('resumes whatever turn was kept on an answer that was to no turn', async () => {
    const { handler, runs } = takingUp();

    await handler.on(answered(null));

    expect(runs.resume).toHaveBeenCalledWith(
      RUN,
      null,
      'answered',
      [],
      NO_TOOL_CHANGE,
      false,
    );
  });

  it('resumes no turn of another run', async () => {
    const { handler, runs } = takingUp();

    await handler.on(answered(AwaitedTurn.of(RunId.of('run_0'), 1)));

    expect(runs.resume).toHaveBeenCalledWith(
      RUN,
      null,
      'answered',
      [],
      NO_TOOL_CHANGE,
      false,
    );
  });

  it('leaves the run alone while its task does not take it up', async () => {
    const { handler, runs } = takingUp(false);

    await handler.on(answered(AwaitedTurn.of(RUN, 1)));

    expect(runs.resume).not.toHaveBeenCalled();
  });

  describe('a call of the run whose outcome Spotlight did not learn (R11-P2-96)', () => {
    it('is cleared by an answer that clears the calls before the question, so the run may call again', async () => {
      const { handler, effects, claimAt } = takingUp();
      await claimAt(BEFORE);

      await handler.on(answered(null, ASKED_AT));

      await expect(effects.find(OPENING)).resolves.toEqual({ state: 'none' });
    });

    it('stays when it started after the question, as it may still be running', async () => {
      const { handler, effects, claimAt } = takingUp();
      await claimAt(AFTER);

      await handler.on(answered(null, ASKED_AT));

      await expect(effects.find(OPENING)).resolves.toEqual({
        state: 'started',
        startedAt: AFTER,
      });
    });

    it('stays when it started before the question but may still run, as the answer came soon after', async () => {
      const { handler, effects, claimAt } = takingUp(true, AFTER);
      await claimAt(BEFORE);

      await handler.on(answered(null, ASKED_AT));

      await expect(effects.find(OPENING)).resolves.toMatchObject({
        state: 'started',
      });
    });

    it('stays while the run still runs, and on a delivery again once it is taken up', async () => {
      const { handler, effects, runs, claimAt } = takingUp(false);
      await claimAt(BEFORE);

      await handler.on(answered(null, ASKED_AT));

      await expect(effects.find(OPENING)).resolves.toMatchObject({
        state: 'started',
      });
      expect(runs.resume).not.toHaveBeenCalled();
    });

    it('stays for an answer that clears nothing, an event recorded before the cutoff existed included', async () => {
      const { handler, effects, claimAt } = takingUp();
      await claimAt(BEFORE);
      const recordedBefore = answered(null);
      Reflect.deleteProperty(recordedBefore, 'unknownOutcomeCutoff');

      await handler.on(answered(null));
      await handler.on(recordedBefore);

      await expect(effects.find(OPENING)).resolves.toMatchObject({
        state: 'started',
      });
    });

    it('stays for another run, and a settled call stays settled', async () => {
      const { handler, effects, claimAt } = takingUp();
      const other = { ...OPENING, scope: 'run:run_10:tool:pull-request' };
      const settled = { ...OPENING, request: { title: 'Fix the docs' } };
      await claimAt(BEFORE, other);
      await claimAt(BEFORE, settled);
      await effects.settle(settled, {
        url: 'https://github.com/acme/widgets/pull/7',
      });

      await handler.on(answered(null, ASKED_AT));

      await expect(effects.find(other)).resolves.toMatchObject({
        state: 'started',
      });
      await expect(effects.find(settled)).resolves.toMatchObject({
        state: 'settled',
      });
    });
  });
});
