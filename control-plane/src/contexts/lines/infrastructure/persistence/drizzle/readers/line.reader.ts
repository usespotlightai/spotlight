import { LineMapper } from '@lines/application/mappers/line.mapper';
import type {
  LineDetail,
  LineReaderPort,
  LineReplayCheckSummary,
  LineSourceSummary,
  StationSummary,
} from '@lines/application/ports/line-reader.port';
import type { StationKind } from '@lines/domain/entities/station.entity';
import { LineSearchPolicy } from '@lines/domain/value-objects/search-policy.vo';
import {
  type ConfigSourceRow,
  type LineSearchRow,
  line,
  lineReaction,
  lineRepository,
  type ReplayCheckRow,
  type StationAlertRow,
  type StationJudgeRow,
  type StationSearchRow,
  station,
  stationRoute,
  stationSkill,
  stationTool,
} from '@lines/infrastructure/persistence/drizzle/schemas/line.schema';
import {
  lineSearchOf,
  stationSearchOf,
} from '@lines/infrastructure/persistence/drizzle/search-rows';
import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

const nextStation = alias(station, 'next_station');

const STATION_COLUMNS = {
  stationId: station.id,
  stationKey: station.key,
  stationName: station.name,
  stationPosition: station.position,
  stationColor: station.color,
  stationDescription: station.description,
  stationHarness: station.harness,
  stationModel: station.model,
  stationEffort: station.effort,
  stationAgentPrompt: station.agentPrompt,
  stationJudge: station.judge,
  stationAlerts: station.alerts,
  stationSearch: station.search,
  stationKind: station.kind,
  stationFinishes: station.finishes,
};

type StationRow = {
  stationId: string;
  stationKey: string;
  stationName: string;
  stationPosition: number;
  stationColor: string;
  stationDescription: string | null;
  stationHarness: string | null;
  stationModel: string | null;
  stationEffort: string | null;
  stationAgentPrompt: string | null;
  stationJudge: StationJudgeRow | null;
  stationAlerts: StationAlertRow[];
  stationSearch: StationSearchRow | null;
  stationKind: StationKind;
  stationFinishes: boolean;
};

type Row = {
  lineId: string;
  lineKey: string;
  lineName: string;
  lineSource: ConfigSourceRow | null;
  lineDefaultAgent: string | null;
  lineReplayCheck: ReplayCheckRow | null;
  lineSearch: LineSearchRow | null;
} & { [K in keyof StationRow]: StationRow[K] | null };

type ReactionRow = {
  lineId: string;
  happening: string;
  from: string | null;
  to: string;
};

type RepositoryRow = {
  lineId: string;
  repository: string;
};

type SkillRow = {
  stationId: string;
  skill: string;
};

type ToolRow = {
  stationId: string;
  tool: string;
};

type RouteRow = {
  stationId: string;
  to: string;
};

const hasStation = (row: Row): row is Row & StationRow =>
  row.stationId !== null;

@Injectable()
export class DrizzleLineReader implements LineReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  // All in one snapshot, so that a line saved meanwhile does not come with the parts of two versions. It stays on the root database: inside a transaction Drizzle drops the isolation level without a word.
  ofTeam(teamId: TeamId): Promise<LineDetail[]> {
    return this.db.transaction((tx) => linesOf(tx, teamId), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  }
}

const linesOf = async (
  db: DrizzleDatabase,
  teamId: TeamId,
): Promise<LineDetail[]> => {
  const rows = await db
    .select({
      lineId: line.id,
      lineKey: line.key,
      lineName: line.name,
      lineSource: line.source,
      lineDefaultAgent: line.defaultAgent,
      lineReplayCheck: line.replayCheck,
      lineSearch: line.search,
      ...STATION_COLUMNS,
    })
    .from(line)
    .leftJoin(station, eq(station.lineId, line.id))
    .where(eq(line.teamId, teamId.value))
    .orderBy(line.createdAt, line.id, station.position);

  const reactions = await db
    .select({
      lineId: lineReaction.lineId,
      happening: lineReaction.happening,
      from: lineReaction.fromStationId,
      to: lineReaction.toStationId,
    })
    .from(lineReaction)
    .innerJoin(line, eq(line.id, lineReaction.lineId))
    .where(eq(line.teamId, teamId.value))
    .orderBy(lineReaction.happening, lineReaction.fromStationId);

  const repositories = await db
    .select({
      lineId: lineRepository.lineId,
      repository: lineRepository.repository,
    })
    .from(lineRepository)
    .innerJoin(line, eq(line.id, lineRepository.lineId))
    .where(eq(line.teamId, teamId.value))
    .orderBy(lineRepository.repository);

  const skills = await db
    .select({ stationId: stationSkill.stationId, skill: stationSkill.skill })
    .from(stationSkill)
    .innerJoin(station, eq(station.id, stationSkill.stationId))
    .innerJoin(line, eq(line.id, station.lineId))
    .where(eq(line.teamId, teamId.value))
    .orderBy(stationSkill.position);

  const tools = await db
    .select({ stationId: stationTool.stationId, tool: stationTool.tool })
    .from(stationTool)
    .innerJoin(station, eq(station.id, stationTool.stationId))
    .innerJoin(line, eq(line.id, station.lineId))
    .where(eq(line.teamId, teamId.value))
    .orderBy(stationTool.position);
  const routes = await db
    .select({
      stationId: stationRoute.stationId,
      to: stationRoute.toStationId,
    })
    .from(stationRoute)
    .innerJoin(station, eq(station.id, stationRoute.stationId))
    .innerJoin(nextStation, eq(nextStation.id, stationRoute.toStationId))
    .innerJoin(line, eq(line.id, station.lineId))
    .where(eq(line.teamId, teamId.value))
    .orderBy(nextStation.position, nextStation.id);

  return group(rows, reactions, repositories, skills, tools, routes);
};

const summaryOf = (
  row: StationRow,
  search: LineSearchPolicy,
  skills: readonly SkillRow[],
  tools: readonly ToolRow[],
  routes: readonly RouteRow[],
): StationSummary => ({
  id: row.stationId,
  key: row.stationKey,
  name: row.stationName,
  position: row.stationPosition,
  color: row.stationColor,
  description: row.stationDescription,
  harness: row.stationHarness,
  model: row.stationModel,
  effort: row.stationEffort,
  agentPrompt: row.stationAgentPrompt,
  judge: row.stationJudge && {
    ...row.stationJudge,
    mustHold: row.stationJudge.mustHold ?? [],
  },
  alerts: row.stationAlerts,
  search: LineMapper.searchToSummary(
    search.resolvedFor({
      kind: row.stationKind,
      search: stationSearchOf(row.stationSearch),
    }),
  ),
  kind: row.stationKind,
  skills: skills
    .filter((each) => each.stationId === row.stationId)
    .map((each) => each.skill),
  tools: tools
    .filter((each) => each.stationId === row.stationId)
    .map((each) => each.tool),
  passesTo: routes
    .filter((each) => each.stationId === row.stationId)
    .map((each) => each.to),
  ends: row.stationFinishes,
});

const group = (
  rows: Row[],
  reacting: readonly ReactionRow[],
  working: readonly RepositoryRow[],
  skills: readonly SkillRow[],
  tools: readonly ToolRow[],
  routes: readonly RouteRow[],
): LineDetail[] => {
  const lines = new Map<
    string,
    {
      key: string;
      name: string;
      source: LineSourceSummary | null;
      defaultAgent: string | null;
      replayCheck: LineReplayCheckSummary | null;
      search: LineSearchPolicy;
      stations: StationSummary[];
    }
  >();

  for (const row of rows) {
    const line = lines.get(row.lineId) ?? {
      key: row.lineKey,
      name: row.lineName,
      source: row.lineSource
        ? { repository: row.lineSource.repository, path: row.lineSource.path }
        : null,
      defaultAgent: row.lineDefaultAgent,
      replayCheck: row.lineReplayCheck
        ? {
            maxRegressions: row.lineReplayCheck.maxRegressions,
            ceiling: row.lineReplayCheck.ceiling,
            currency: row.lineReplayCheck.currency,
            minGain: row.lineReplayCheck.minGain,
          }
        : null,
      search: lineSearchOf(row.lineSearch) ?? LineSearchPolicy.DEFAULT,
      stations: [],
    };

    if (hasStation(row)) {
      line.stations.push(summaryOf(row, line.search, skills, tools, routes));
    }

    lines.set(row.lineId, line);
  }

  return [...lines].map(([id, line]) => ({
    id,
    key: line.key,
    name: line.name,
    stations: line.stations,
    reactions: reacting
      .filter((each) => each.lineId === id)
      .map(({ happening, from, to }) => ({ happening, from, to })),
    repositories: working
      .filter((each) => each.lineId === id)
      .map((each) => LineMapper.storedRepositoryToSummary(each.repository)),
    source: line.source,
    defaultAgent: line.defaultAgent,
    replayCheck: line.replayCheck,
    search: LineMapper.lineSearchToSummary(line.search),
  }));
};
