import { createHash } from 'node:crypto';

import { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { Pool } from 'pg';

import type { JudgedRunFixture } from './fixture';
import type { SemiLiveApp } from './semi-live-app';

/**
 * Picks the stored runs a semi-live run judges, from the dev stack: first runs of the team's lines from the last 30
 * days of its clock, on the side the product reads them on today (sent back with no outside cause and no retraction,
 * or accepted uncorrected), each with a change people accepted to compare with. Runs are spread over stations, in an
 * order fixed by their ids, so that a frozen pick does not lean on one station.
 */
interface CandidateRow {
  readonly run_id: string;
  readonly workspace_id: string;
  readonly line_id: string;
  readonly station_id: string;
  readonly line: string;
  readonly station: string;
}

const CANDIDATES = `
  select rf.run_id, rf.workspace_id, rf.line_id, rf.station_id, l.key as line, st.name as station
  from run_fact rf
  join line l on l.id = rf.line_id
  join station st on st.id = rf.station_id
  where rf.team_id = $1
    and rf.run_number = 1
    and rf.ran
    and rf.ended_at > (select max(ended_at) from run_fact where team_id = $1) - interval '30 days'
  order by rf.ended_at desc
  limit 800`;

const orderOf = (run: string): string =>
  createHash('sha256').update(run).digest('hex');

// Round-robin over stations, each station's runs in their fixed order.
const spread = (
  runs: readonly JudgedRunFixture[],
  count: number,
): readonly JudgedRunFixture[] => {
  const byStation = new Map<string, JudgedRunFixture[]>();

  for (const run of [...runs].sort((one, other) =>
    orderOf(one.runId).localeCompare(orderOf(other.runId)),
  )) {
    byStation.set(run.stationId, [
      ...(byStation.get(run.stationId) ?? []),
      run,
    ]);
  }

  const picked: JudgedRunFixture[] = [];
  const queues = [...byStation.keys()]
    .sort()
    .map((station) => byStation.get(station) ?? []);

  while (picked.length < count && queues.some((each) => each.length > 0)) {
    for (const queue of queues) {
      const next = queue.shift();

      if (next && picked.length < count) {
        picked.push(next);
      }
    }
  }

  return picked;
};

export const freezeJudgedRuns = async (
  app: SemiLiveApp,
  databaseUrl: string,
  teamId: string,
  perSide: number,
): Promise<{
  readonly accepted: readonly JudgedRunFixture[];
  readonly sentBack: readonly JudgedRunFixture[];
}> => {
  const pool = new Pool({ connectionString: databaseUrl });

  try {
    const { rows } = await pool.query<CandidateRow>(CANDIDATES, [teamId]);
    const runs = rows.map((row) => RunId.of(row.run_id));
    const read = await app.get<UncorrectedRuns>(UncorrectedRuns).among(runs);
    const references = await app
      .get<AcceptedChanges>(AcceptedChanges)
      .referencesOf(
        runs.filter(
          (each) =>
            read.sentBack.has(each.value) || read.uncorrected.has(each.value),
        ),
      );
    const fixtureOf = (row: CandidateRow): JudgedRunFixture => ({
      runId: row.run_id,
      workspaceId: row.workspace_id,
      lineId: row.line_id,
      stationId: row.station_id,
      line: row.line,
      station: row.station,
    });
    const referenced = rows.filter((row) => references.has(row.run_id));

    return {
      accepted: spread(
        referenced
          .filter(
            (row) =>
              read.uncorrected.has(row.run_id) &&
              !read.sentBack.has(row.run_id),
          )
          .map(fixtureOf),
        perSide,
      ),
      sentBack: spread(
        referenced
          .filter((row) => read.sentBack.has(row.run_id))
          .map(fixtureOf),
        perSide,
      ),
    };
  } finally {
    await pool.end();
  }
};
