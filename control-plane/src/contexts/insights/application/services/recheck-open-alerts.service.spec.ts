import type { OpenAlertStationsPort } from '@insights/application/ports/open-alert-stations.port';
import { RecheckOpenAlerts } from '@insights/application/services/recheck-open-alerts.service';
import type { WatchStations } from '@insights/application/services/watch-stations.service';
import { TEAM, WORKSPACE } from '@insights/runs.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it, vi } from 'vitest';

const HOUR = 60 * 60_000;

const keyOf = (at: number): string => `station_${String(at).padStart(3, '0')}`;

const keys = (from: number, to: number): string[] =>
  Array.from({ length: to - from }, (_, at) => keyOf(from + at));

const rechecking = (stations: number) => {
  const checked: string[] = [];
  const recheck = vi.fn<WatchStations['recheck']>(async ({ stationId }) => {
    checked.push(stationId.value);
  });
  const page = vi.fn<OpenAlertStationsPort['page']>(async (after, most) =>
    keys(0, stations)
      .filter((each) => after === null || each > after.value)
      .slice(0, most)
      .map((each) => ({
        workspaceId: WORKSPACE,
        teamId: TEAM,
        lineId: LineId.of('line_1'),
        stationId: StationId.of(each),
      })),
  );
  const warn = vi.fn<LoggerPort['warn']>();
  const error = vi.fn<LoggerPort['error']>();
  const clock = { at: Date.parse('2026-12-24T09:00:00.000Z') };
  const job = new RecheckOpenAlerts(
    { page },
    partial<WatchStations>({ recheck }),
    { now: () => new Date(clock.at), sleep: async () => {} },
    partial<LoggerPort>({ warn, error }),
  );

  return { job, checked, recheck, page, warn, error, clock };
};

const gone = async (): Promise<never> => {
  throw new Error('the database is gone');
};

describe('RecheckOpenAlerts', () => {
  it('rechecks every station with an open alert once, a page at a time', async () => {
    const { job, checked } = rechecking(205);

    await job.processDue();
    expect(checked).toEqual(keys(0, 100));

    await job.processDue();
    await job.processDue();
    await job.processDue();
    expect(checked).toEqual(keys(0, 205));
  });

  it('starts again an hour after the end of the last page', async () => {
    const { job, checked, clock } = rechecking(101);

    await job.processDue();
    clock.at += HOUR / 2;
    await job.processDue();
    clock.at += HOUR - 1;
    await job.processDue();
    expect(checked).toHaveLength(101);

    clock.at += 1;
    await job.processDue();
    expect(checked).toHaveLength(201);
  });

  it('goes on after a station it cannot recheck, and says so once in a pass', async () => {
    const { job, checked, recheck, error, warn } = rechecking(3);
    recheck.mockRejectedValueOnce(new Error('an unreadable alert'));

    await job.processDue();
    await job.processDue();

    expect(checked).toEqual(keys(1, 3));
    expect(error).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();
  });

  it('stops when the database is gone, and goes on from the same station a minute later', async () => {
    const { job, checked, recheck, page, error, warn, clock } = rechecking(3);
    const answers = page.getMockImplementation() ?? gone;
    recheck
      .mockImplementationOnce(async ({ stationId }) => {
        checked.push(stationId.value);
      })
      .mockImplementationOnce(async () => {
        page.mockImplementation(gone);
        return gone();
      });

    await job.processDue();
    await job.processDue();
    clock.at += 60_000;
    await job.processDue();
    expect(checked).toEqual(keys(0, 1));
    expect(warn).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();

    page.mockImplementation(answers);
    clock.at += 60_000;
    await job.processDue();
    expect(checked).toEqual(keys(0, 3));
  });
});
