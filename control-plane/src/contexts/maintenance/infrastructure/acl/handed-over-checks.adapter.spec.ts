import type {
  RunCheckFailure,
  RunCheckFailuresPort,
} from '@change-review/application/ports/run-check-failures.port';
import type {
  StationWindowRun,
  StationWindowRunsPort,
} from '@insights/application/ports/station-window-runs.port';
import { HandedOverChecks } from '@maintenance/infrastructure/acl/handed-over-checks.adapter';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const PLACE = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  stationId: StationId.of('station_build'),
};

const runOf = (index: number): StationWindowRun => ({
  runId: `run_${index}`,
  taskId: `task_${index}`,
  beganAt: new Date(NOW.getTime() - index * 60_000),
  fingerprint: null,
  agentFingerprint: null,
});

const failureOf = (index: number, command = 'npm test'): RunCheckFailure => ({
  runId: `run_${index}`,
  repository: 'acme/api',
  command,
  output: 'FAIL',
});

const checksOf = (input: {
  runs: readonly StationWindowRun[];
  failures: readonly RunCheckFailure[];
  asked?: { runs: number[]; perCheck: number[] };
}) => {
  const runs: StationWindowRunsPort = {
    between: async (_place, read) => {
      input.asked?.runs.push(read.count);
      return input.runs.slice(0, read.count);
    },
  };
  const failures: RunCheckFailuresPort = {
    ofRuns: async (_workspaceId, read) => {
      input.asked?.perCheck.push(read.perCheck);
      const kept = new Map<string, number>();

      return input.failures.filter((each) => {
        const seen = (kept.get(each.command) ?? 0) + 1;
        kept.set(each.command, seen);
        return read.runIds.includes(each.runId) && seen <= read.perCheck;
      });
    },
  };

  return new HandedOverChecks(runs, failures);
};

const read = (caps: { runs: number; perCheck: number }) => ({
  after: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
  until: NOW,
  outputTail: 1_200,
  ...caps,
});

describe('the handed-over checks of a station', () => {
  it('reads one past each cap and gives the failures when no cap is reached', async () => {
    const asked = { runs: [] as number[], perCheck: [] as number[] };
    const runs = [0, 1, 2].map(runOf);
    const checks = checksOf({
      runs,
      failures: [failureOf(0), failureOf(1)],
      asked,
    });

    const result = await checks.failedBetween(
      PLACE,
      read({ runs: 3, perCheck: 2 }),
    );

    expect(asked).toEqual({ runs: [4], perCheck: [3] });
    expect(result.kind === 'read' ? result.failures : []).toHaveLength(2);
  });

  it('is cut when the window holds more runs than it reads', async () => {
    const checks = checksOf({
      runs: [0, 1, 2, 3].map(runOf),
      failures: [failureOf(0)],
    });

    expect(
      await checks.failedBetween(PLACE, read({ runs: 3, perCheck: 2 })),
    ).toEqual({ kind: 'cut', cap: { most: 3, of: 'runs' } });
  });

  it('is cut when one check fails more often than it reads, and not for another check', async () => {
    const runs = [0, 1, 2, 3].map(runOf);

    expect(
      await checksOf({
        runs,
        failures: [failureOf(0), failureOf(1), failureOf(2)],
      }).failedBetween(PLACE, read({ runs: 10, perCheck: 2 })),
    ).toEqual({
      kind: 'cut',
      cap: { most: 2, of: 'failures of one check' },
    });
    expect(
      (
        await checksOf({
          runs,
          failures: [
            failureOf(0),
            failureOf(1),
            failureOf(2, 'npm run lint'),
            failureOf(3, 'npm run lint'),
          ],
        }).failedBetween(PLACE, read({ runs: 10, perCheck: 2 }))
      ).kind,
    ).toBe('read');
  });
});
