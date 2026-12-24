import { StationAlertStatesInMemory } from '@insights/alerts.fake-spec';
import { RecheckOpenAlerts } from '@insights/application/services/recheck-open-alerts.service';
import type { WatchStations } from '@insights/application/services/watch-stations.service';
import { StationAlertState } from '@insights/domain/aggregates/station-alert-state.aggregate';
import { AlertId } from '@insights/domain/value-objects/alert-id.vo';
import { AlertRule } from '@insights/domain/value-objects/alert-rule.vo';
import { TEAM, WORKSPACE } from '@insights/runs.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-24T09:00:00.000Z');

const RULE = AlertRule.of({ measure: 'failed_rate', above: 0.4, over: 1 });

const keyOf = (at: number): string => `station_${String(at).padStart(3, '0')}`;

const rechecking = async (stations: number) => {
  const alertStates = new StationAlertStatesInMemory();

  for (let at = 0; at < stations; at += 1) {
    await alertStates.add(
      StationAlertState.start({
        workspaceId: WORKSPACE,
        teamId: TEAM,
        lineId: LineId.of('line_1'),
        stationId: StationId.of(keyOf(at)),
      }).check(
        [
          {
            rule: RULE,
            reading: {
              value: 1,
              baseline: null,
              runId: RunId.of('run_1'),
              taskId: TaskId.of('task_1'),
            },
          },
        ],
        NOW,
        () => AlertId.of(`alert_${at}`),
      ),
    );
  }

  const checked: string[] = [];
  const recheck = vi.fn<WatchStations['recheck']>(async ({ stationId }) => {
    checked.push(stationId.value);
  });
  const warn = vi.fn();
  const clock = { at: NOW };
  const job = new RecheckOpenAlerts(
    alertStates,
    partial<WatchStations>({ recheck }),
    { now: () => clock.at, sleep: async () => {} },
    partial<LoggerPort>({ warn }),
  );

  return { job, checked, recheck, warn, clock };
};

describe('RecheckOpenAlerts', () => {
  it('rechecks every station with an open alert once, also past one page', async () => {
    const { job, checked } = await rechecking(205);

    await job.processDue();

    expect(checked).toEqual(Array.from({ length: 205 }, (_, at) => keyOf(at)));
  });

  it('goes on after a station it could not recheck', async () => {
    const { job, checked, recheck, warn } = await rechecking(2);
    recheck.mockRejectedValueOnce(new Error('database gone'));

    await job.processDue();

    expect(checked).toEqual([keyOf(1)]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('rechecks once an hour', async () => {
    const { job, checked, clock } = await rechecking(1);

    await job.processDue();
    await job.processDue();
    clock.at = new Date(NOW.getTime() + 60 * 60_000);
    await job.processDue();

    expect(checked).toEqual([keyOf(0), keyOf(0)]);
  });
});
