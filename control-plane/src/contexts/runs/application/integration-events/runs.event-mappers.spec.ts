import { RUNS_EVENT_MAPPERS } from '@runs/application/integration-events/runs.event-mappers';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import { RunEnded } from '@runs/domain/events/run-ended.event';
import { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import { RunResumed } from '@runs/domain/events/run-resumed.event';
import { RunStartHooksSkipped } from '@runs/domain/events/run-start-hooks-skipped.event';
import { RunUsageRecorded } from '@runs/domain/events/run-usage-recorded.event';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandedOverFile } from '@runs/domain/value-objects/handed-over-file.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { HarnessSession } from '@runs/domain/value-objects/harness-session.vo';
import { Money } from '@runs/domain/value-objects/money.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import {
  MeasuredRunUsage,
  UnknownRunUsage,
} from '@runs/domain/value-objects/run-usage.vo';
import { Tokens } from '@runs/domain/value-objects/tokens.vo';
import { ToolUse } from '@runs/domain/value-objects/tool-use.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { LatencyHistogram } from '@shared-kernel/domain/value-objects/latency-histogram.vo';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const RECORDED_AT = new Date('2026-10-02T09:30:00.000Z');
const ENDED_AT = new Date('2026-10-02T09:00:00.000Z');

const published = (event: DomainEvent) =>
  RUNS_EVENT_MAPPERS.filter((each) => each.from === event.kind).flatMap(
    (each) => {
      const mapped = each.map(event, RECORDED_AT);

      return mapped ? [mapped] : [];
    },
  );

const WORKSPACE = WorkspaceId.of('ws_1');
const RUN = RunId.of('run_1');
const SUBJECT = orderedFor.holdingTurn('task_1', 0).requester;
const METERED = ModelUsage.none()
  .with({
    inputTokens: 300,
    outputTokens: 40,
    cost: { amount: 0.002, currency: 'USD' },
  })
  .with({ inputTokens: 100, outputTokens: null, cost: null });

describe('RUNS_EVENT_MAPPERS', () => {
  it('publishes a run that resumed', () => {
    expect(published(new RunResumed(RUN, WORKSPACE))).toEqual([
      { kind: 'runs.run-resumed.v1', runId: 'run_1', workspaceId: 'ws_1' },
    ]);
  });

  // Work decides its task note from this field, not from the run's wording (R11-P1-94).
  it.each([
    [
      "git fetch in qa-tidepool: exit status 128: remote: Spotlight could not reach GitHub.\nfatal: unable to access 'http://control-plane:3000/api/git/run_1/qa-tidepool/': The requested URL returned error: 502",
      true,
    ],
    ['fatal: The requested URL returned error: 403', false],
  ])(
    'publishes whether a run could not fetch because GitHub sent Spotlight no answer, for %j',
    (detail, unanswered) => {
      const [ended] = published(
        new RunEnded(
          RUN,
          WORKSPACE,
          SUBJECT,
          RunOutcome.of({
            exitCode: ExitCode.notRun(),
            failed: true,
            setupFailed: true,
            unfetched: true,
            detail,
          }).after(4),
          null,
          null,
          null,
          RunAttempt.of(RUN, 1),
          false,
          true,
          false,
          ENDED_AT,
          'turn',
        ),
      );

      expect(ended).toMatchObject({
        failure: 'unfetched',
        githubUnanswered: unanswered,
      });
    },
  );

  it('publishes the end of a task run, with its report, session and runner', () => {
    expect(
      published(
        new RunEnded(
          RUN,
          WORKSPACE,
          SUBJECT,
          RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
          RunnerId.of('runner_1'),
          Handover.of({
            next: 'review',
            note: 'done',
            attachments: [
              HandedOverFile.of({
                id: 'file_1',
                name: 'shot.png',
                contentType: 'image/png',
                size: 3,
              }),
            ],
          }),
          HarnessSession.of('session_1'),
          RunAttempt.of(RUN, 1),
          false,
          true,
          true,
          ENDED_AT,
          'turn',
        ),
      ),
    ).toEqual([
      {
        kind: 'runs.run-ended.v1',
        runId: 'run_1',
        workspaceId: 'ws_1',
        requester: {
          owner: 'requester',
          kind: 'subject',
          id: 'task_1',
          token: '0',
          team: 'team_1',
        },
        attempt: 1,
        endedBy: 'turn',
        outcome: 'completed',
        failure: null,
        exitCode: 0,
        message: null,
        githubUnanswered: false,
        stopped: false,
        started: true,
        askedAPerson: false,
        handsOver: true,
        reported: true,
        report: {
          next: 'review',
          note: 'done',
          suggest: null,
          files: [
            {
              id: 'file_1',
              name: 'shot.png',
              contentType: 'image/png',
              size: 3,
            },
          ],
        },
        session: 'session_1',
        claimedBy: 'runner_1',
        expiredLeases: 0,
        endedAt: ENDED_AT.toISOString(),
      },
    ]);
  });

  it('publishes what a run cost once its usage is recorded, with who asked for it and whether it is listed', () => {
    expect(
      published(
        new RunUsageRecorded(
          RUN,
          WORKSPACE,
          RunRequester.of({
            owner: 'replays',
            kind: 'search',
            id: 'search_1',
            token: '2',
            team: TeamId.of('team_1'),
          }),
          false,
          RunAttempt.of(RUN, 1),
          MeasuredRunUsage.of({
            ms: 60_000,
            steps: 12,
            errors: 1,
            changedLines: 40,
            contextTokens: 40_000,
            contextWindow: 200_000,
            contextOverflowed: false,
            harnessCost: Money.of(0.42, 'USD'),
            spentCosts: [Money.of(0.42, 'USD'), Money.of(0.1, 'EUR')],
            unpricedCalls: 1,
            tokens: Tokens.of({ input: 1_200, output: 900, cacheRead: 80_000 }),
            tools: ToolUse.of({
              servers: [
                {
                  server: 'linear',
                  calls: 2,
                  failed: 1,
                  latency: LatencyHistogram.timing([300, 900]),
                  lastCallFailed: true,
                },
              ],
              skills: ['our-migrations'],
            }),
            metered: METERED,
          }),
        ),
      ),
    ).toEqual([
      {
        kind: 'runs.run-usage-recorded.v2',
        runId: 'run_1',
        workspaceId: 'ws_1',
        requester: {
          owner: 'replays',
          kind: 'search',
          id: 'search_1',
          token: '2',
          team: 'team_1',
        },
        listed: false,
        attempt: 1,
        usage: {
          known: true,
          ms: 60_000,
          steps: 12,
          errors: 1,
          changedLines: 40,
          contextTokens: 40_000,
          contextWindow: 200_000,
          contextOverflowed: false,
          harnessCost: 0.42,
          harnessCurrency: 'USD',
          spentCosts: [
            { amount: 0.42, currency: 'USD' },
            { amount: 0.1, currency: 'EUR' },
          ],
          unpricedCalls: 1,
          inputTokens: 1_200,
          outputTokens: 900,
          cacheReadTokens: 80_000,
          cacheWriteTokens: null,
          servers: [
            {
              server: 'linear',
              calls: 2,
              failed: 1,
              latency: LatencyHistogram.timing([300, 900]).counts,
              lastCallFailed: true,
            },
          ],
          skillsRead: ['our-migrations'],
          metered: {
            calls: 2,
            inputTokens: 400,
            outputTokens: 40,
            cost: null,
          },
        },
      },
    ]);
  });

  const usageRecorded = (metered: ModelUsage) =>
    new RunUsageRecorded(
      RUN,
      WORKSPACE,
      SUBJECT,
      true,
      RunAttempt.of(RUN, 1),
      MeasuredRunUsage.of({
        ms: 60_000,
        steps: 1,
        errors: 0,
        changedLines: 0,
        contextTokens: null,
        contextWindow: null,
        contextOverflowed: false,
        harnessCost: Money.of(0.42, 'USD'),
        spentCosts: [Money.of(0.42, 'USD')],
        unpricedCalls: 0,
        tokens: Tokens.of({ input: 1_200, output: 900 }),
        tools: ToolUse.of({ servers: [], skills: [] }),
        metered,
      }),
    );

  it('publishes metered usage also for a run whose tools called no model', () => {
    const events = published(usageRecorded(ModelUsage.none()));

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'runs.run-usage-recorded.v2',
      usage: {
        harnessCost: 0.42,
        metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
      },
    });
  });

  it('publishes what a run’s tools spent', () => {
    const events = published(
      usageRecorded(
        ModelUsage.none().with({
          inputTokens: 300,
          outputTokens: 40,
          cost: { amount: 0.002, currency: 'USD' },
        }),
      ),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'runs.run-usage-recorded.v2',
      usage: {
        harnessCost: 0.42,
        harnessCurrency: 'USD',
        metered: {
          calls: 1,
          inputTokens: 300,
          outputTokens: 40,
          cost: { amount: 0.002, currency: 'USD' },
        },
      },
    });
  });

  it('publishes the usage of a run as unknown, with why and no measure, where it could not be read', () => {
    expect(
      published(
        new RunUsageRecorded(
          RUN,
          WORKSPACE,
          SUBJECT,
          true,
          RunAttempt.of(RUN, 1),
          UnknownRunUsage.because('usage-entry-unreadable'),
        ),
      ),
    ).toEqual([
      {
        kind: 'runs.run-usage-recorded.v2',
        runId: 'run_1',
        workspaceId: 'ws_1',
        requester: SUBJECT.parts,
        listed: true,
        attempt: 1,
        usage: { known: false, reason: 'usage-entry-unreadable' },
      },
    ]);
  });

  it('publishes which hooks a run’s start skipped', () => {
    expect(
      published(
        new RunStartHooksSkipped(
          RUN,
          WORKSPACE,
          SUBJECT,
          RunAttempt.of(RUN, 2),
          ENDED_AT,
          [{ hook: 'notify', because: 'it is not read-only' }],
        ),
      ),
    ).toEqual([
      {
        kind: 'runs.run-start-hooks-skipped.v1',
        runId: 'run_1',
        workspaceId: 'ws_1',
        requester: {
          owner: 'requester',
          kind: 'subject',
          id: 'task_1',
          token: '0',
          team: 'team_1',
        },
        attempt: 2,
        at: ENDED_AT.toISOString(),
        skipped: [{ hook: 'notify', because: 'it is not read-only' }],
      },
    ]);
  });

  it('publishes the end of a run another requester ordered, with that requester', () => {
    const replay = orderedFor.isolated('run_1').requester;

    expect(
      published(
        new RunEnded(
          RUN,
          WORKSPACE,
          replay,
          RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
          null,
          Handover.of({ next: 'review', note: 'Over to you.' }),
          null,
          RunAttempt.of(RUN, 1),
          true,
          true,
          true,
          ENDED_AT,
          'turn',
        ),
      ),
    ).toEqual([
      {
        kind: 'runs.run-ended.v1',
        runId: 'run_1',
        workspaceId: 'ws_1',
        requester: {
          owner: 'isolated',
          kind: 'trial',
          id: 'run_1',
          token: null,
          team: 'team_1',
        },
        attempt: 1,
        endedBy: 'turn',
        outcome: 'completed',
        failure: null,
        exitCode: 0,
        message: null,
        githubUnanswered: false,
        stopped: false,
        started: true,
        askedAPerson: true,
        handsOver: true,
        reported: true,
        report: {
          next: 'review',
          note: 'Over to you.',
          suggest: null,
          files: [],
        },
        session: null,
        claimedBy: null,
        expiredLeases: 0,
        endedAt: ENDED_AT.toISOString(),
      },
    ]);
    expect(
      published(
        new RunExhausted(
          RUN,
          WORKSPACE,
          replay,
          RunAttempt.of(RUN, 3),
          3,
          false,
          'runner-lost',
          true,
          ENDED_AT,
        ),
      ),
    ).toEqual([
      expect.objectContaining({
        kind: 'runs.run-ended.v1',
        endedBy: 'exhaustion',
        outcome: 'exhausted',
        failure: 'runner-lost',
        askedAPerson: false,
        handsOver: false,
        report: null,
        expiredLeases: 3,
        attempt: 3,
      }),
    ]);
    expect(
      published(
        new RunCancelled(
          RUN,
          WORKSPACE,
          orderedFor.isolated('search_1', undefined, 'isolated', 'search')
            .requester,
          RunAttempt.of(RUN, 2),
          false,
          true,
          ENDED_AT,
        ),
      ),
    ).toEqual([
      expect.objectContaining({
        endedBy: 'cancellation',
        outcome: 'cancelled',
        failure: null,
        started: true,
        requester: expect.objectContaining({
          kind: 'search',
          id: 'search_1',
        }) as unknown,
      }),
    ]);
    expect(
      published(
        new RunCancelled(
          RUN,
          WORKSPACE,
          orderedFor.spec().requester,
          RunAttempt.of(RUN, 2),
          false,
          true,
          ENDED_AT,
          'timed-out',
        ),
      ),
    ).toEqual([
      expect.objectContaining({
        outcome: 'cancelled',
        failure: 'timed-out',
      }),
    ]);
    expect(
      published(
        new RunCancelled(
          RUN,
          WORKSPACE,
          orderedFor.spec().requester,
          RunAttempt.of(RUN, 1),
          false,
          false,
          ENDED_AT,
        ),
      ).map((each) => each.kind),
    ).toEqual(['runs.run-ended.v1']);
  });
});
