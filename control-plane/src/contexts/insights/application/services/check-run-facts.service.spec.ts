import { CheckRunFacts } from '@insights/application/services/check-run-facts.service';
import type {
  RunFactsDrift,
  RunFactsMaintenance,
} from '@insights/application/services/project-run-facts.service';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const setUp = (drift: RunFactsDrift = { checked: 4, repaired: [] }) => {
  let now = new Date('2026-10-14T12:00:00Z');
  const facts: RunFactsMaintenance = {
    repairEndedSince: vi.fn().mockResolvedValue(drift),
    projectWithoutStationOutcome: vi.fn().mockResolvedValue(0),
    projectUnsettledAmong: vi.fn(),
    rebuild: vi.fn(),
    workspaces: vi.fn(),
  };
  const logger: LoggerPort = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  const check = new CheckRunFacts(
    facts,
    { now: () => now, sleep: vi.fn() },
    logger,
    entriesApart(() => now).apart,
  );

  return {
    check,
    facts,
    logger,
    later: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
};

describe('CheckRunFacts', () => {
  it('projects again, on every pass, the facts stored without their station outcome', async () => {
    const { check, facts, later } = setUp();

    await check.processDue();
    later(HOUR);
    await check.processDue();

    expect(facts.projectWithoutStationOutcome).toHaveBeenCalledTimes(2);
    expect(facts.repairEndedSince).toHaveBeenCalledTimes(1);
  });

  it('still repairs drift on schedule when a backfill batch fails', async () => {
    const { check, facts } = setUp();
    vi.mocked(facts.projectWithoutStationOutcome).mockRejectedValue(
      new Error('a bad batch'),
    );

    await expect(check.processDue()).rejects.toThrow('a bad batch');

    expect(facts.repairEndedSince).toHaveBeenCalledTimes(1);
  });

  it('checks the runs that ended in the last three days', async () => {
    const { check, facts } = setUp();

    await check.processDue();

    expect(facts.repairEndedSince).toHaveBeenCalledWith(
      new Date(new Date('2026-10-14T12:00:00Z').getTime() - 3 * DAY),
      expect.anything(),
    );
  });

  it('checks again only after six hours', async () => {
    const { check, facts, later } = setUp();

    await check.processDue();
    later(5 * HOUR);
    await check.processDue();
    later(HOUR);
    await check.processDue();

    expect(facts.repairEndedSince).toHaveBeenCalledTimes(2);
  });

  it('checks again a minute after a check was cut short', async () => {
    const { check, facts, later } = setUp();
    vi.mocked(facts.repairEndedSince).mockRejectedValueOnce(
      new Error('the database is gone'),
    );

    await expect(check.processDue()).rejects.toThrow('the database is gone');
    await check.processDue();
    expect(facts.repairEndedSince).toHaveBeenCalledTimes(1);

    later(60_000);
    await check.processDue();
    await check.processDue();
    expect(facts.repairEndedSince).toHaveBeenCalledTimes(2);
  });

  it('says nothing when every fact matches its run', async () => {
    const { check, logger } = setUp();

    await check.processDue();

    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('warns with the repaired runs when facts had drifted', async () => {
    const { check, logger } = setUp({ checked: 9, repaired: ['r1', 'r2'] });

    await check.processDue();

    expect(logger.warn).toHaveBeenCalledWith(
      { checked: 9, repaired: 2, runIds: ['r1', 'r2'] },
      'Run facts had drifted from their runs and were repaired',
    );
  });
});
