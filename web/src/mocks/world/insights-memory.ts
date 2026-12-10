import type { InsightsMemoryResponseDto, MemoryResponseDto } from '@/lib/api';
import type { HistoryRun } from '@/mocks/world/insights-history';
import {
  type PeriodName,
  spanOf,
  within,
} from '@/mocks/world/insights-measures';
import { profileOf } from '@/mocks/world/insights-profiles';
import { runsIn, tallyOf, verdictsOf } from '@/mocks/world/insights-tally';
import {
  FORGOTTEN_SEED,
  placeOfMemory,
  teamMemories,
} from '@/mocks/world/team-memories';

const standingAt = (memory: MemoryResponseDto, at: number): boolean =>
  Date.parse(memory.stoodFrom) <= at &&
  (memory.stoodUntil === null || at < Date.parse(memory.stoodUntil));

const writesCode = (run: HistoryRun): boolean =>
  profileOf(run.stationId)?.checks ?? false;

const matches = (memory: MemoryResponseDto, run: HistoryRun): boolean => {
  const place = placeOfMemory(run.teamId, memory);

  return (
    (memory.scope === 'team' || place.lineId === run.lineId) &&
    (memory.scope !== 'station' || place.stationId === run.stationId) &&
    (memory.repository === null ||
      run.repositories.includes(memory.repository)) &&
    (memory.scope !== 'team' || writesCode(run))
  );
};

const briefedWith = (
  memories: readonly MemoryResponseDto[],
  run: HistoryRun,
): MemoryResponseDto[] =>
  memories.filter(
    (memory) => standingAt(memory, run.at) && matches(memory, run),
  );

const recalled = (run: HistoryRun): boolean =>
  Array.from(run.runId).reduce((sum, letter) => sum + letter.charCodeAt(0), 0) %
    9 <
  2;

export const memoryOf = (
  teamId: string,
  name: PeriodName,
): InsightsMemoryResponseDto => {
  const span = spanOf(name);
  const memories = teamMemories()[teamId] ?? [];
  const runs = runsIn(teamId, span.now);
  const briefings = runs.map((run) => ({
    run,
    memories: briefedWith(memories, run),
  }));
  const briefed = briefings.filter((each) => each.memories.length > 0);
  const withMemories = briefed.map((each) => each.run);
  const withoutMemories = briefings
    .filter((each) => each.memories.length === 0)
    .map((each) => each.run);
  const briefedIds = new Set(
    briefed.flatMap((each) => each.memories.map((memory) => memory.key)),
  );
  const recalledIds = new Set(
    briefed
      .filter((each) => recalled(each.run))
      .flatMap((each) =>
        each.memories
          .filter((memory) => memory.scope !== 'team')
          .map((memory) => memory.key),
      ),
  );

  const cutThenRead = memories
    .filter((memory) => recalledIds.has(memory.key))
    .slice(0, 2)
    .map((memory, index) => ({
      revisionId: memory.revisionId,
      key: memory.key,
      body: memory.body,
      runs: 2 - index,
    }));

  return {
    period: span.period,
    standingCount: memories.length,
    memoriesBriefed: briefedIds.size,
    memoriesRead: recalledIds.size,
    memoriesRecalled: Math.min(recalledIds.size, 1),
    memoriesDelivered: Math.ceil(recalledIds.size / 2),
    memoriesCutThenRead: cutThenRead.length,
    runsBriefed: withMemories.length,
    runsRead: withMemories.filter(recalled).length,
    runsRecalled: Math.min(withMemories.filter(recalled).length, 1),
    runsDelivered: Math.ceil(withMemories.filter(recalled).length / 2),
    runsCutThenRead: cutThenRead.reduce((sum, each) => sum + each.runs, 0),
    cutThenRead,
    forgotten: (memories.length === 0 ? [] : (FORGOTTEN_SEED()[teamId] ?? []))
      .filter((each) => within(Date.parse(each.at), span.now))
      .sort((one, other) => other.at.localeCompare(one.at)),
    withMemories: tallyOf(withMemories),
    withoutMemories: tallyOf(withoutMemories),
    verdicts: verdictsOf(withoutMemories, withMemories),
  };
};
