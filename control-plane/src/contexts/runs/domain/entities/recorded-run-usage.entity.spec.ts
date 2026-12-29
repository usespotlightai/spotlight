import { RecordedRunUsage } from '@runs/domain/entities/recorded-run-usage.entity';
import { Money } from '@runs/domain/value-objects/money.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import { UnknownRunUsage } from '@runs/domain/value-objects/run-usage.vo';
import { Tokens } from '@runs/domain/value-objects/tokens.vo';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const SEARCH = RunRequester.of({
  owner: 'replays',
  kind: 'search',
  id: 'search_1',
  token: '2',
  team: TeamId.of('team_1'),
});

const recorded = () =>
  RecordedRunUsage.of({
    run: {
      id: RunId.of('run_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      requester: SEARCH,
      listed: false,
      attempt: RunAttempt.of(RunId.of('run_1'), 2),
    },
    readings: () => [
      {
        handedOver: true,
        ms: 4_000,
        steps: [{ status: 'failed', change: null }],
        spent: { used: 10, size: 200, cost: Money.of(0.5, 'USD') },
        spentBySession: new Map([
          ['session_1', { used: 10, size: 200, cost: Money.of(0.5, 'USD') }],
        ]),
        tokens: Tokens.of({ input: 7 }),
        metered: ModelUsage.none(),
        calls: [],
        sessionTotals: new Map(),
        usageUnreadable: false,
        contextOverflowed: false,
        workingCopyChangedLines: null,
      },
    ],
    skillHomes: [],
  });

describe('RecordedRunUsage', () => {
  it('raises one usage event, with who asked for the run and whether it is listed, once the usage is first recorded', () => {
    const event = recorded().recordedFirst(true);

    expect(event).toMatchObject({
      kind: 'run.usage-recorded',
      requester: SEARCH,
      listed: false,
      attempt: RunAttempt.of(RunId.of('run_1'), 2),
      usage: {
        known: true,
        ms: 4_000,
        steps: 1,
        errors: 1,
        harnessCost: Money.of(0.5, 'USD'),
        spentCosts: [Money.of(0.5, 'USD')],
        unpricedCalls: 0,
        tokens: Tokens.of({ input: 7 }),
      },
    });
    expect(event?.runId.value).toBe('run_1');
  });

  it('raises the usage as unknown, with its reason and no measures, where it could not be read', () => {
    const { run } = recorded();
    const event = RecordedRunUsage.unknown({
      run,
      reason: 'recording-failed',
    }).recordedFirst(true);

    expect(event?.usage).toEqual(UnknownRunUsage.because('recording-failed'));
    expect(event?.attempt).toEqual(RunAttempt.of(RunId.of('run_1'), 2));
  });

  it('raises nothing where the usage of the attempt was recorded before', () => {
    expect(recorded().recordedFirst(false)).toBeNull();
  });

  it('announces the stored usage again as it was recorded', () => {
    const first = recorded();
    const again = RecordedRunUsage.rehydrate(first.run, first.usage);

    expect(again.announced()).toEqual(first.recordedFirst(true));
  });
});
