import { createHash } from 'node:crypto';

import { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { Pool } from 'pg';

import type { JudgedRunFixture } from './fixture';
import type { SemiLiveApp } from './semi-live-app';

/**
 * Picks the stored runs a semi-live run judges, from the dev stack: first runs of the team's lines from the last 30
 * days of its clock, on the side the product reads them on today (accepted uncorrected, or sent back), the sent-back
 * side only where the send-back was plainly the agent's fault, each with a change people accepted to compare with.
 * Runs are spread over stations, in an order fixed by their ids, so that a frozen pick does not lean on one station.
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

// The sent-back runs plainly sent back for the agent's own work: a person sent the run back, or a review found a fault
// in it, with no outside cause (base-moved under #1366, retry, infrastructure stop) and no retraction. The product's
// sent-back side also counts runs only steered by a message (a rate limit, a doubt) and conflicts a review was handed.
const AGENTS_FAULT = `
  select rf.run_id
  from run_fact rf
  where rf.run_id = any($1)
    and rf.deciding_action is distinct from 'accepted'
    and not exists (
      select 1 from correction c
      where c.run_id = rf.run_id
        and (c.outside_cause is not null or c.retracted_at is not null)
    )
    and (
      rf.deciding_action = 'sent-back'
      or exists (
        select 1 from correction c
        where c.run_id = rf.run_id
          and c.source <> 'message'
          and c.verdict <> 'none'
      )
    )`;

// The accepted runs people took as they were: accepted, or moved on to the next station. The product also reads a
// parked first run of a task accepted later as uncorrected, but nobody accepted that run.
const TAKEN_AS_THEY_WERE = `
  select rf.run_id
  from run_fact rf
  where rf.run_id = any($1)
    and rf.resolution in ('accepted', 'moved-on')`;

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
    const agentsFault = new Set(
      (
        await pool.query<{ run_id: string }>(AGENTS_FAULT, [[...read.sentBack]])
      ).rows.map((row) => row.run_id),
    );

    const taken = new Set(
      (
        await pool.query<{ run_id: string }>(TAKEN_AS_THEY_WERE, [
          [...read.uncorrected],
        ])
      ).rows.map((row) => row.run_id),
    );

    return {
      accepted: spread(
        referenced
          .filter(
            (row) =>
              read.uncorrected.has(row.run_id) &&
              !read.sentBack.has(row.run_id) &&
              taken.has(row.run_id),
          )
          .map(fixtureOf),
        perSide,
      ),
      sentBack: spread(
        referenced
          .filter(
            (row) =>
              read.sentBack.has(row.run_id) && agentsFault.has(row.run_id),
          )
          .map(fixtureOf),
        perSide,
      ),
    };
  } finally {
    await pool.end();
  }
};
