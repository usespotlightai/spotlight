import { ResumePausedCalibrations } from '@replays/application/services/resume-paused-calibrations.service';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  app,
  BUILD,
  createSet,
  DELIVERY,
  db,
  drained,
  judged,
  openSearchFlow,
  owner,
  replayRow,
  team,
  tenTasks,
  WITHIN,
} from './support/search-flow';

openSearchFlow(undefined, { SPOTLIGHT_REPLAY_CALIBRATION: 'refuse' });

const RUN_COST = 0.25;

const calibrationPath = () =>
  `/api/teams/${team.teamId.value}/stations/${BUILD}/calibration`;

const withReplayCheckCeiling = (ceiling: number) =>
  db
    .update(schema.line)
    .set({
      replayCheck: {
        maxRegressions: 0,
        ceiling,
        currency: 'USD',
        minGain: 0.05,
      },
    })
    .where(eq(schema.line.id, DELIVERY));

const endingsOf = async (replayId: string) =>
  (
    await db
      .select({ result: schema.replayEntry.result })
      .from(schema.replayEntry)
      .where(eq(schema.replayEntry.replayId, replayId))
  ).map((each) => each.result);

const replayed = () => drained(() => ({ score: 4, cost: RUN_COST }));

describe('a calibration that reaches its ceiling halfway (R11)', () => {
  it('pauses keeping what it read, resumes once the ceiling is raised, and reads the station from both halves for the price of one calibration', async () => {
    // Ten tasks twice at 0.25 USD a run need 5 USD; the written ceiling holds about half.
    await withReplayCheckCeiling(2.6);
    await createSet(tenTasks);

    const replayId = bodyOf<{ measuringReplayId: string }>(
      await owner().post(calibrationPath()).expect(201),
    ).measuringReplayId;

    await replayed();

    expect((await replayRow(replayId))?.state).toBe('paused');

    const before = (await endingsOf(replayId)).filter(
      (each) => each === 'completed',
    ).length;

    expect(before).toBeGreaterThanOrEqual(6);
    expect(before).toBeLessThanOrEqual(14);

    // A start names what the paused one needs rather than starting another.
    const refused = bodyOf<{ title: string; detail: string }>(
      await owner().post(calibrationPath()).expect(409),
    );

    expect(refused.detail).toMatch(
      /^Paused: raise its ceiling to \$\d+\.00\.$/,
    );

    const searchability = bodyOf<{
      paused: {
        replayId: string;
        kind: string;
        note: string;
        raise: { ceiling: string; to: { amount: number } } | null;
      } | null;
    }>(
      await owner()
        .get(`/api/teams/${team.teamId.value}/stations/${BUILD}/searchability`)
        .expect(200),
    );

    expect(searchability.paused).toMatchObject({
      replayId,
      kind: 'ceiling',
      note: refused.detail,
    });

    // It offers Propose $X for that ceiling, in the station row and the plan alike (R11-P2-86).
    const raiseTo = Number(/\$(\d+)\.00/.exec(refused.detail)?.[1]);

    expect(searchability.paused?.raise).toMatchObject({
      ceiling: 'replay_check',
      to: { amount: raiseTo },
    });
    expect(
      bodyOf<{ raise: unknown }>(
        await owner().get(`${calibrationPath()}/plan`).expect(200),
      ).raise,
    ).toEqual(searchability.paused?.raise);

    // Terraform raises the ceiling; Spotlight takes the paused calibration up again, once its cancelled runs let go.
    await withReplayCheckCeiling(20);
    await eventually(async () => {
      await app.get(ResumePausedCalibrations).lineChanged(LineId.of(DELIVERY));

      return (await replayRow(replayId))?.state === 'queued';
    }, WITHIN);

    await replayed();

    const reading = await eventually(async () => {
      await judged();

      return bodyOf<{
        reading: { replayId: string; runs: number } | null;
      }>(await owner().get(calibrationPath()).expect(200)).reading;
    }, WITHIN);

    expect((await replayRow(replayId))?.state).toBe('finished');
    expect(reading).toMatchObject({ replayId, runs: 20 });
    expect(
      (await endingsOf(replayId)).every((each) => each === 'completed'),
    ).toBe(true);

    const spent = bodyOf<{
      lastCalibration: { replayId: string; spent: { amount: number } } | null;
    }>(
      await owner()
        .get(
          `/api/teams/${team.teamId.value}/lines/${DELIVERY}/stations/${BUILD}/running-replays`,
        )
        .expect(200),
    ).lastCalibration;

    // Twenty runs once each: one full calibration, not one and a half.
    expect(spent?.replayId).toBe(replayId);
    expect(spent?.spent.amount).toBeCloseTo(20 * RUN_COST);
  }, 240_000);
});
