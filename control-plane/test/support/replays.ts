import { randomUUID } from 'node:crypto';

import type { LineDefinitionStation } from '@lines/application/contracts/line-definition.contract';
import {
  LINE_RESOURCES,
  type LineResourcesPort,
} from '@lines/application/ports/line-resources.port';
import type { INestApplication } from '@nestjs/common';
import {
  LINES as REPLAYS_LINES,
  type LinesPort as ReplaysLinesPort,
} from '@replays/application/ports/lines.port';
import {
  PEOPLE,
  type PeoplePort,
} from '@replays/application/ports/people.port';
import { LiveCandidates } from '@replays/application/services/live-candidates.service';
import { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import { StationConfigs } from '@replays/application/services/station-configs.service';
import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { AGENT, aBudget, sha256 } from '@replays/domain/replays.fake-spec';
import {
  currentBaselineFor,
  needsBaseline,
} from '@replays/domain/services/baseline';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayedHooks } from '@replays/domain/value-objects/replayed-hooks.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationPath } from '@replays/domain/value-objects/station-path.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { DrizzleCandidateRepository } from '@replays/infrastructure/persistence/drizzle/repositories/candidate.repository';
import { DrizzleReplaySetRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay-set.repository';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

let planned = 0;

export const plannedCandidate = async (
  app: INestApplication,
  lineId: string,
  stationKey: string,
  block: Record<string, unknown>,
): Promise<string> => {
  const station = await app
    .get<ReplaysLinesPort>(REPLAYS_LINES)
    .keyed(LineId.of(lineId), stationKey);
  const teamKey =
    station && (await app.get<PeoplePort>(PEOPLE).teamKey(station.teamId));
  const validated =
    station &&
    (await app
      .get(StationConfigs)
      .validate(LineId.of(lineId), station.stationId, block));
  const address =
    station && nonEmpty(teamKey)
      ? StationPath.of(teamKey, station.lineKey, station.key)
      : null;

  if (!station || !address || !validated?.ok) {
    throw new Error(`Station ${stationKey} cannot replay the planned block.`);
  }

  planned += 1;

  const candidate = Candidate.plan({
    id: CandidateId.of(randomUUID()),
    station,
    address,
    block: StationBlock.of(block),
    fingerprint: validated.fingerprint,
    hashes: validated.hashes,
    scoring: validated.scoring,
    changedFrom: validated.changedFrom,
    ref: PlannedRef.of({ pullRequest: planned }),
    line: null,
    hooks: ReplayedHooks.none(),
    at: new Date(),
  });

  await app.get(DrizzleCandidateRepository).add(candidate);

  return candidate.id.value;
};

export interface StartedReplay {
  readonly id: string;
  readonly baselineId: string | null;
}

// A search whose seed is the baseline, told to nobody, so that it proposes nothing.
const searchOver = async (
  app: INestApplication,
  set: ReplaySet,
  live: Candidate,
  baselineId: ReplayId,
): Promise<SearchId> => {
  const id = SearchId.of(randomUUID());
  const search = Search.start({
    id,
    set: set.snapshot,
    agent: AGENT,
    budget: aBudget({ concurrency: 10 }),
    calibrates: false,
    objective: 'success',
    split: HeldOutSplit.drawn({
      searchId: id,
      entries: set.entries,
      hash: sha256,
    }),
    seed: { candidate: live.asSeed, replayId: baselineId },
    trigger: 'schedule',
    requests: [],
    at: new Date(),
    by: ChangeActor.spotlight(set.workspaceId),
  });

  search.pullEvents();
  await app.get(DrizzleSearchRepository).add(search);

  return id;
};

export const startedReplay = async (
  app: INestApplication,
  setId: string,
  terms: {
    readonly candidate: string;
    readonly amount: number;
    readonly repeats?: number;
    // Of a search, whose changes are compared side by side with the baseline's.
    readonly ofSearch?: boolean;
  },
): Promise<StartedReplay> => {
  const sets = app.get(DrizzleReplaySetRepository);
  const replays = app.get(DrizzleReplayRepository);
  const snapshots = app.get(LiveCandidates);
  const repeats = terms.repeats ?? 1;
  const ceiling = Money.ceiling(terms.amount, 'USD');

  await app.get(RefreshReplaySets).refreshBefore(ReplaySetId.of(setId));

  const seen = await sets.find(ReplaySetId.of(setId));

  if (!seen) {
    throw new Error(`Replay set ${setId} not found.`);
  }

  const requested =
    terms.candidate === 'live'
      ? null
      : await app
          .get(DrizzleCandidateRepository)
          .find(CandidateId.of(terms.candidate));
  const config = await app
    .get(StationConfigs)
    .live(seen.station.lineId, seen.station.stationId);

  if (!config) {
    throw new Error(`Station of replay set ${setId} is not live.`);
  }

  const scoring = config.hashes.scoring;
  const wantedBefore = needsBaseline(
    seen,
    await replays.ofSet(seen.id),
    scoring,
    repeats,
  );
  const live = !requested || wantedBefore ? await snapshots.taken(seen) : null;
  const id = ReplayId.of(randomUUID());
  const baselineId = ReplayId.of(randomUUID());

  const started = await app
    .get<TransactionPort>(TRANSACTION)
    .inTransaction(async () => {
      const set = await sets.locked(seen.id);

      if (!set) {
        throw new Error(`Replay set ${setId} not found.`);
      }

      const ofSet = await replays.ofSet(set.id);
      const needed = needsBaseline(set, ofSet, scoring, repeats);
      const asBaseline = needed && !requested;
      const wanting =
        requested && needed && live
          ? { id: baselineId, candidate: live.asReplayed, repeats, ceiling }
          : null;
      const searchId =
        terms.ofSearch === true
          ? await searchOver(app, set, present(live), baselineId)
          : null;

      await replays.add(
        Replay.start({
          judge: A_TEAM_JUDGE,
          id,
          set: set.snapshot,
          candidate: (requested ?? present(live)).asReplayed,
          baseline: asBaseline,
          ceiling,
          repeats,
          pairwiseReferenceId: asBaseline
            ? null
            : (wanting?.id ??
              currentBaselineFor(set, ofSet, scoring, repeats)?.id ??
              null),
          at: new Date(),
          by: ChangeActor.spotlight(set.workspaceId),
          wanting,
          ...(searchId ? { searchId } : {}),
        }),
      );

      return {
        id: id.value,
        baselineId: asBaseline ? id.value : wanting ? baselineId.value : null,
      };
    });

  if (requested && started.baselineId === null) {
    await snapshots.release(live);
  }

  return started;
};

export const replayOf = async (
  app: INestApplication,
  id: string,
): Promise<Replay> => {
  const found = await app.get(DrizzleReplayRepository).find(ReplayId.of(id));

  if (!found) {
    throw new Error(`Replay ${id} not found.`);
  }

  return found;
};

export const writtenStation = async (
  app: INestApplication,
  lineId: string,
  key: string,
): Promise<LineDefinitionStation> => {
  const station = (
    await app.get<LineResourcesPort>(LINE_RESOURCES).withId(LineId.of(lineId))
  )?.definition.stations.find((each) => each.key === key);

  if (!station) {
    throw new Error(`Line ${lineId} defines no station ${key}.`);
  }

  return station;
};
