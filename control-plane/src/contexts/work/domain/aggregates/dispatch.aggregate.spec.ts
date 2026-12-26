import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  Dispatch,
  type DispatchStage,
} from '@work/domain/aggregates/dispatch.aggregate';
import { DispatchEnded } from '@work/domain/events/dispatch-ended.event';
import { InvalidDispatchTransitionError } from '@work/domain/exceptions/invalid-dispatch-transition.error';
import { BriefedMemories } from '@work/domain/value-objects/briefed-memories.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import {
  DispatchEnding,
  type DispatchOutcome,
} from '@work/domain/value-objects/dispatch-ending.vo';
import {
  runOrderOf,
  trialOrderOf,
} from '@work/domain/value-objects/dispatch-order.fake-spec';
import { DispatchOrder } from '@work/domain/value-objects/dispatch-order.vo';
import type { DispatchSubject } from '@work/domain/value-objects/dispatch-subject';
import { StationConfig } from '@work/domain/value-objects/station-config.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-07T10:00:00.000Z');
const LATER = new Date('2026-11-07T10:05:00.000Z');
const RUN = RunId.of('run_1');
const STATION = StationId.of('station_1');

const CONFIG = StationConfig.rehydrate(
  {
    prompt: null,
    harness: 'dev',
    model: null,
    effort: null,
    profile: null,
    image: null,
    repositories: [],
    skills: [],
    tools: [],
    decisions: false,
    memories: false,
    memoryFiles: [],
  },
  'f'.repeat(64),
);

const TASK: DispatchSubject = {
  kind: 'task',
  taskId: TaskId.of('task_1'),
  revision: TaskRevision.of(2),
  stationId: STATION,
  driver: 'line' as const,
};

const CHAT: DispatchSubject = { kind: 'chat', chatId: ChatId.of('chat_1') };

const TRIAL: DispatchSubject = {
  kind: 'trial',
  basedOn: RunId.of('run_0'),
  taskId: TaskId.of('task_1'),
  stationId: STATION,
  asOf: NOW,
  repositories: [{ path: 'api', repository: Repository.of('acme/api') }],
  followUp: null,
};

const MEMORIES = BriefedMemories.of({
  briefed: [{ id: 'memory_1', key: 'memory-1' }],
  omitted: [],
});

const ordering = (subject: DispatchSubject = TASK) => ({
  id: RUN,
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  subject,
  configuredAs: subject.kind === 'chat' ? null : CONFIG,
  now: NOW,
});

const ordered = (
  subject: DispatchSubject = TASK,
  briefedMemories = BriefedMemories.none(),
) =>
  Dispatch.ordered({
    ...ordering(subject),
    briefedMemories,
    order: runOrderOf(RUN),
  });

const ending = (
  outcome: DispatchOutcome,
  failure: RunFailureCode | null = null,
) =>
  DispatchEnding.of({
    endedAt: LATER,
    outcome,
    failure,
    stopped: false,
  });

const kinds = (dispatch: Dispatch) =>
  dispatch.pullEvents().map((each) => each.kind);

describe('Dispatch', () => {
  it('asks for its run to be enqueued once a task or chat orders it', () => {
    expect(kinds(ordered())).toEqual(['dispatch.ordered']);
    expect(kinds(ordered(CHAT))).toEqual(['dispatch.ordered']);
  });

  it('is refused at once when there is no order for its station', () => {
    const refused = Dispatch.unorderable(ordering());

    expect(refused.refusedBecause).toBe('no-order');
    expect(kinds(refused)).toEqual(['dispatch.refused']);
  });

  it('records a trial with the order it returns, without asking anyone to enqueue it', () => {
    const order = trialOrderOf(RUN);
    const trial = Dispatch.trialOrdered({ ...ordering(TRIAL), order });

    expect(trial.order).toBe(order);
    expect(kinds(trial)).toEqual([]);
    expect(() => Dispatch.trialOrdered({ ...ordering(TASK), order })).toThrow(
      InvalidDispatchTransitionError,
    );
    expect(() =>
      Dispatch.ordered({
        ...ordering(TRIAL),
        order: runOrderOf(RUN),
      }),
    ).toThrow(InvalidDispatchTransitionError);
  });

  it('leaves the enqueue of a trial to its requester', () => {
    const trial = Dispatch.trialOrdered({
      ...ordering(TRIAL),
      order: trialOrderOf(RUN),
    });

    expect(() => trial.enqueuedAsRun()).toThrow(InvalidDispatchTransitionError);
    expect(trial.settled).toBe(false);
  });

  it('refuses an order of another kind or of another run', () => {
    expect(() =>
      Dispatch.ordered({ ...ordering(TASK), order: trialOrderOf(RUN) }),
    ).toThrow(InvalidDispatchTransitionError);
    expect(() =>
      Dispatch.ordered({
        ...ordering(TASK),
        order: runOrderOf(RunId.of('run_other')),
      }),
    ).toThrow(InvalidDispatchTransitionError);
    expect(() =>
      DispatchOrder.of({ kind: 'run', runId: RUN, snapshot: {} }),
    ).toThrow(InvalidDispatchTransitionError);
    expect(runOrderOf(RUN).equals(runOrderOf(RUN))).toBe(true);
    expect(runOrderOf(RUN).equals(trialOrderOf(RUN))).toBe(false);
  });

  it('records a station config only for a run at a station, and always for a trial', () => {
    expect(() =>
      Dispatch.ordered({
        ...ordering(CHAT),
        configuredAs: CONFIG,
        order: runOrderOf(RUN),
      }),
    ).toThrow(InvalidDispatchTransitionError);
    expect(() =>
      Dispatch.trialOrdered({
        ...ordering(TRIAL),
        configuredAs: null,
        order: trialOrderOf(RUN),
      }),
    ).toThrow(InvalidDispatchTransitionError);
  });

  it('records the station variant arm only for a task’s run with a station config', () => {
    const variant = { id: 'canary_1', arm: 'variant' as const };

    expect(
      Dispatch.ordered({
        ...ordering(),
        configuredAs: CONFIG,
        variant,
        order: runOrderOf(RUN),
      }).variant,
    ).toEqual(variant);
    expect(() =>
      Dispatch.ordered({
        ...ordering(),
        configuredAs: null,
        variant,
        order: runOrderOf(RUN),
      }),
    ).toThrow(InvalidDispatchTransitionError);
    expect(() =>
      Dispatch.ordered({
        ...ordering(CHAT),
        configuredAs: null,
        variant,
        order: runOrderOf(RUN),
      }),
    ).toThrow(InvalidDispatchTransitionError);
  });

  it('records the tools its task’s marks enabled only for a task’s run', () => {
    const ISSUE = Tool.of('sentry.get-issue');

    expect(
      Dispatch.ordered({
        ...ordering(),
        toolsOnMarks: [ISSUE],
        order: runOrderOf(RUN),
      }).toolsOnMarks,
    ).toEqual([ISSUE]);
    expect(ordered().toolsOnMarks).toEqual([]);
    expect(() =>
      Dispatch.ordered({
        ...ordering(CHAT),
        toolsOnMarks: [ISSUE],
        order: runOrderOf(RUN),
      }),
    ).toThrow(InvalidDispatchTransitionError);
  });

  it('records the repositories its task checks out only for a task’s run, each once', () => {
    const API = Repository.of('acme/api');

    expect(
      Dispatch.ordered({
        ...ordering(),
        repositories: [API],
        order: runOrderOf(RUN),
      }).repositories,
    ).toEqual([API]);
    expect(ordered().repositories).toEqual([]);
    expect(() =>
      Dispatch.ordered({
        ...ordering(CHAT),
        repositories: [API],
        order: runOrderOf(RUN),
      }),
    ).toThrow(InvalidDispatchTransitionError);
    expect(() =>
      Dispatch.ordered({
        ...ordering(),
        repositories: [API, Repository.of('Acme/API')],
        order: runOrderOf(RUN),
      }),
    ).toThrow(InvalidDispatchTransitionError);
  });

  it('records a tool its task’s marks enabled once, and never one its station config lists', () => {
    const ISSUE = Tool.of('sentry.get-issue');

    expect(() =>
      Dispatch.ordered({
        ...ordering(),
        toolsOnMarks: [ISSUE, Tool.of('sentry.get-issue')],
        order: runOrderOf(RUN),
      }),
    ).toThrow(InvalidDispatchTransitionError);
    expect(() =>
      Dispatch.ordered({
        ...ordering(),
        configuredAs: StationConfig.rehydrate(
          { ...CONFIG.parts, tools: ['sentry.get-issue'] },
          CONFIG.fingerprint,
        ),
        toolsOnMarks: [ISSUE],
        order: runOrderOf(RUN),
      }),
    ).toThrow(InvalidDispatchTransitionError);
  });

  it('follows its task’s marks on a resume: it gains the tools they enable now and loses the others', () => {
    const ISSUE = Tool.of('sentry.get-issue');
    const EVENT = Tool.of('sentry.get-latest-event');
    const LINEAR = Tool.of('linear.get-issue');
    const dispatch = Dispatch.ordered({
      ...ordering(),
      configuredAs: StationConfig.rehydrate(
        { ...CONFIG.parts, tools: ['pull-request'] },
        CONFIG.fingerprint,
      ),
      toolsOnMarks: [LINEAR],
      order: runOrderOf(RUN),
    });

    const changed = dispatch.withToolsOnMarks([
      ISSUE,
      EVENT,
      ISSUE,
      Tool.of('pull-request'),
    ]);

    expect(changed.added).toEqual([ISSUE, EVENT]);
    expect(changed.removed).toEqual([LINEAR]);
    expect(changed.dispatch.toolsOnMarks).toEqual([ISSUE, EVENT]);
    expect(dispatch.withToolsOnMarks([LINEAR]).dispatch).toBe(dispatch);
    expect(ordered(CHAT).withToolsOnMarks([ISSUE]).added).toEqual([]);
  });

  it('says which memories it was briefed with once its run exists, and keeps no order after that', () => {
    const enqueued = ordered(TASK, MEMORIES);
    enqueued.pullEvents();

    const marked = enqueued.enqueuedAsRun();

    expect(marked.enqueued).toBe(true);
    expect(marked.order).toBeNull();
    expect(kinds(marked)).toEqual(['dispatch.briefed']);
    expect(kinds(ordered().enqueuedAsRun())).toEqual(['dispatch.ordered']);
    expect(marked.enqueuedAsRun()).toBe(marked);
  });

  it('is refused only before its run exists, and never enqueued once refused', () => {
    const withdrawn = ordered().refusedFor('withdrawn');

    expect(withdrawn.refusedBecause).toBe('withdrawn');
    expect(withdrawn.refusedFor('order-refused')).toBe(withdrawn);
    expect(() => withdrawn.enqueuedAsRun()).toThrow(
      InvalidDispatchTransitionError,
    );
    expect(() => ordered().enqueuedAsRun().refusedFor('withdrawn')).toThrow(
      InvalidDispatchTransitionError,
    );
  });

  it('is withdrawn when its task went on before its run exists, and stays with its run otherwise', () => {
    const withdrawn = ordered().noLongerHeld(false);
    const left = ordered(TASK, MEMORIES).noLongerHeld(true);

    expect(withdrawn.refusedBecause).toBe('withdrawn');
    expect(kinds(withdrawn)).toEqual(['dispatch.ordered', 'dispatch.refused']);
    expect(left.enqueued).toBe(true);
    expect(kinds(left)).toEqual(['dispatch.ordered', 'dispatch.briefed']);
  });

  it('is not superseded when it failed and its task only took that up', () => {
    const failed = ordered()
      .noLongerHeld(true)
      .ended(ending('failed', 'timed-out'), false);

    expect(failed.detachedAt).toBeNull();
    expect(failed.superseded).toBe(false);
    expect(failed.detached(LATER).superseded).toBe(true);
  });

  it('ends once, whether or not its enqueueing was marked first', () => {
    const ended = ordered().ended(ending('completed'), true);
    ended.pullEvents();

    expect(ended.ending?.outcome).toBe('completed');
    expect(ended.ended(ending('failed', 'exited'), false)).toBe(ended);
    expect(ended.enqueuedAsRun().enqueued).toBe(true);
    expect(kinds(ordered(CHAT).ended(ending('completed'), true))).toEqual([
      'dispatch.ordered',
      'dispatch.ended',
    ]);
  });

  it('hands the work over at its end only where its run hands over', () => {
    const handsOver = (runHandsOver: boolean) =>
      ordered()
        .ended(ending('completed'), runHandsOver)
        .pullEvents()
        .find((each) => each instanceof DispatchEnded)?.handsOver;

    expect(handsOver(true)).toBe(true);
    expect(handsOver(false)).toBe(false);
  });

  it('keeps the end of a trial to itself', () => {
    expect(
      kinds(
        Dispatch.trialOrdered({
          ...ordering(TRIAL),
          order: trialOrderOf(RUN),
        }).ended(ending('completed'), true),
      ),
    ).toEqual([]);
  });

  describe('superseded', () => {
    const failed = ending('failed', 'exited');

    it('is superseded when its task let go of it and it then failed', () => {
      const superseded = ordered().detached(NOW).ended(failed, false);

      expect(superseded.superseded).toBe(true);
      expect(kinds(superseded)).toEqual([
        'dispatch.ordered',
        'dispatch.ended',
        'dispatch.superseded',
      ]);
    });

    it('is superseded the same when it failed before its task let go of it', () => {
      const ended = ordered().ended(failed, false);
      ended.pullEvents();
      const superseded = ended.detached(LATER);

      expect(superseded.superseded).toBe(true);
      expect(kinds(superseded)).toEqual(['dispatch.superseded']);
    });

    it('is not superseded when it failed while its task still held it', () => {
      expect(ordered().ended(failed, false).superseded).toBe(false);
    });

    it('is not superseded when it succeeded, was cancelled or was refused', () => {
      expect(
        ordered().detached(NOW).ended(ending('completed'), true).superseded,
      ).toBe(false);
      expect(
        ordered().detached(NOW).ended(ending('cancelled'), false).superseded,
      ).toBe(false);
      expect(
        ordered().detached(NOW).ended(ending('failed', 'cancelled'), false)
          .superseded,
      ).toBe(false);
      expect(
        ordered().refusedFor('withdrawn').detached(NOW).ended(failed, false)
          .superseded,
      ).toBe(false);
    });

    it('is never superseded for a chat or a trial', () => {
      expect(ordered(CHAT).detached(NOW).ended(failed, false).superseded).toBe(
        false,
      );
      expect(
        Dispatch.trialOrdered({
          ...ordering(TRIAL),
          order: trialOrderOf(RUN),
        })
          .detached(NOW)
          .ended(failed, false).superseded,
      ).toBe(false);
    });
  });

  it('refuses stored state that breaks its rules', () => {
    const enqueued: DispatchStage = { kind: 'enqueued' };
    const stored = {
      id: RUN,
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: null,
      subject: TASK,
      briefedTask: null,
      briefing: null,
      briefedMemories: BriefedMemories.none(),
      configuredAs: null,
      variant: null,
      repositories: [],
      toolsOnMarks: [],
      orderedAt: NOW,
      stage: enqueued,
      detachedAt: null,
      ending: ending('failed', 'exited'),
      superseded: false,
      version: 1,
    };

    expect(Dispatch.rehydrate(stored).version).toBe(1);
    expect(() => Dispatch.rehydrate({ ...stored, superseded: true })).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      Dispatch.rehydrate({
        ...stored,
        subject: CHAT,
        repositories: [Repository.of('acme/api')],
      }),
    ).toThrow(InconsistentStateError);
  });
});
