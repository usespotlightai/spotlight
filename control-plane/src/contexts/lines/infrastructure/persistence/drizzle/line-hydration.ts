import { LinesKeepChangingError } from '@lines/application/errors/lines-keep-changing.error';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { Station } from '@lines/domain/entities/station.entity';
import { AgentPrompt } from '@lines/domain/value-objects/agent-prompt.vo';
import { ConfigSource } from '@lines/domain/value-objects/config-source.vo';
import { DefaultAgent } from '@lines/domain/value-objects/default-agent.vo';
import { DefaultAssignee } from '@lines/domain/value-objects/default-assignee.vo';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { MaintenancePolicy } from '@lines/domain/value-objects/maintenance-policy.vo';
import { Reaction } from '@lines/domain/value-objects/reaction.vo';
import { ReplayCheckPolicy } from '@lines/domain/value-objects/replay-check-policy.vo';
import { RepositorySetup } from '@lines/domain/value-objects/repository-setup.vo';
import { ReviewPolicy } from '@lines/domain/value-objects/review-policy.vo';
import { StationAlert } from '@lines/domain/value-objects/station-alert.vo';
import { StationCheck } from '@lines/domain/value-objects/station-check.vo';
import { StationColor } from '@lines/domain/value-objects/station-color.vo';
import { StationDescription } from '@lines/domain/value-objects/station-description.vo';
import { StationJudge } from '@lines/domain/value-objects/station-judge.vo';
import { StationRoutes } from '@lines/domain/value-objects/station-routes.vo';
import { WarmSandboxCount } from '@lines/domain/value-objects/warm-sandbox-count.vo';
import {
  line,
  lineReaction,
  lineRepository,
  station,
  stationRoute,
  stationSkill,
  stationTool,
} from '@lines/infrastructure/persistence/drizzle/schemas/line.schema';
import {
  lineSearchOf,
  stationSearchOf,
} from '@lines/infrastructure/persistence/drizzle/search-rows';
import type { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SkillKey } from '@shared-kernel/domain/value-objects/skill-key.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq, inArray, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

export type LineRow = typeof line.$inferSelect;
type StationRow = typeof station.$inferSelect;

type Ways = {
  routes: Map<string, string[]>;
  tools: Map<string, string[]>;
  skills: Map<string, string[]>;
};

const toStation = (row: StationRow, ways: Ways): Station =>
  Station.of({
    key: StationKey.of(row.key),
    id: StationId.of(row.id),
    name: StationName.of(row.name),
    position: row.position,
    color: StationColor.of(row.color),
    description: nonEmpty(row.description)
      ? StationDescription.of(row.description)
      : null,
    harness: nonEmpty(row.harness) ? HarnessId.of(row.harness) : null,
    model: nonEmpty(row.model) ? HarnessModel.of(row.model) : null,
    effort: nonEmpty(row.effort) ? Effort.of(row.effort) : null,
    profile: nonEmpty(row.profile) ? ProfileKey.of(row.profile) : null,
    agentPrompt: nonEmpty(row.agentPrompt)
      ? AgentPrompt.of(row.agentPrompt)
      : null,
    check: nonEmpty(row.check) ? StationCheck.of(row.check) : null,
    placement: RunnerPlacement.of(row.runners),
    diffs: row.diffs,
    decisions: row.decisions,
    memories: row.memories,
    judge: row.judge
      ? StationJudge.of({
          claims: row.judge.claims,
          passThreshold: row.judge.passThreshold,
          mustHold: row.judge.mustHold ?? [],
        })
      : null,
    alerts: row.alerts.map((each) => StationAlert.of(each)),
    search: stationSearchOf(row.search),
    kind: row.kind,
    routes: StationRoutes.of({
      stations: (ways.routes.get(row.id) ?? []).map(StationId.of),
      ends: row.finishes,
    }),
    tools: (ways.tools.get(row.id) ?? []).map(Tool.of),
    skills: (ways.skills.get(row.id) ?? []).map(SkillKey.of),
  });

const toLine = (
  line: LineRow,
  stations: readonly StationRow[],
  ways: Ways,
  reactions: readonly Reaction[],
  repositories: readonly LineRepositoryConfig[],
): Line =>
  Line.rehydrate({
    id: LineId.of(line.id),
    workspaceId: WorkspaceId.of(line.workspaceId),
    teamId: TeamId.of(line.teamId),
    key: LineKey.of(line.key),
    name: LineName.of(line.name),
    stations: stations.map((row) => toStation(row, ways)),
    reactions,
    role: nonEmpty(line.role) ? LineRole.of(line.role) : null,
    reviews: line.reviews ? ReviewPolicy.of(line.reviews) : null,
    replayCheck: line.replayCheck
      ? ReplayCheckPolicy.of(line.replayCheck)
      : null,
    search: lineSearchOf(line.search),
    source: line.source ? ConfigSource.of(line.source) : null,
    maintenance: line.maintenance
      ? MaintenancePolicy.withDefaults(line.maintenance)
      : null,
    fileByDefault: line.maintenanceFileDefault,
    placement: RunnerPlacement.of(line.runners).keeping(
      WorkingCopyRequirement.namedBy(
        line.workingCopyStore === null
          ? null
          : WorkingCopyStoreName.of(line.workingCopyStore),
      ),
    ),
    warmSandboxes: WarmSandboxCount.of(line.warmSandboxes),
    defaultAssignee: nonEmpty(line.defaultAssignee)
      ? DefaultAssignee.of(line.defaultAssignee)
      : null,
    defaultAgent:
      line.defaultAgent === null ? null : DefaultAgent.of(line.defaultAgent),
    repositories,
    version: line.version,
  });

const grouped = <Row extends { readonly stationId: string }, Value>(
  rows: readonly Row[],
  valueOf: (row: Row) => Value,
): Map<string, Value[]> => {
  const found = new Map<string, Value[]>();

  for (const row of rows) {
    const values = found.get(row.stationId) ?? [];
    values.push(valueOf(row));
    found.set(row.stationId, values);
  }

  return found;
};

interface PartRow<Part> {
  readonly lineId: string;
  readonly version: number;
  // Null when the line has none, or a station of it has none.
  readonly part: Part | null;
}

interface LineParts {
  readonly stations: readonly StationRow[];
  readonly routes: readonly (typeof stationRoute.$inferSelect)[];
  readonly tools: readonly (typeof stationTool.$inferSelect)[];
  readonly skills: readonly (typeof stationSkill.$inferSelect)[];
  readonly reactions: readonly (typeof lineReaction.$inferSelect)[];
  readonly repositories: readonly (typeof lineRepository.$inferSelect)[];
}

type PartRows = {
  readonly [Kind in keyof LineParts]: readonly PartRow<
    LineParts[Kind][number]
  >[];
};

const nextStation = alias(station, 'next_station');

// Each query starts at the line and brings its version along, also for a line without such parts, so that the parts can be told from those of another version without one more query. All parts come in a fixed order, as briefings list them and a changed briefing misses the prompt cache.
const partRowsOf = async (
  context: DrizzleContext,
  lineIds: readonly string[],
): Promise<PartRows> => {
  const among = inArray(line.id, [...lineIds]);
  const ofLine = { lineId: line.id, version: line.version };
  const [stations, routes, tools, skills, reactions, repositories] =
    await context.concurrently(
      () =>
        context.db
          .select({ ...ofLine, part: station })
          .from(line)
          .leftJoin(station, eq(station.lineId, line.id))
          .where(among)
          .orderBy(station.position),
      () =>
        context.db
          .select({ ...ofLine, part: stationRoute })
          .from(line)
          .leftJoin(station, eq(station.lineId, line.id))
          .leftJoin(stationRoute, eq(stationRoute.stationId, station.id))
          .leftJoin(nextStation, eq(nextStation.id, stationRoute.toStationId))
          .where(among)
          .orderBy(nextStation.position, nextStation.id),
      () =>
        context.db
          .select({ ...ofLine, part: stationTool })
          .from(line)
          .leftJoin(station, eq(station.lineId, line.id))
          .leftJoin(stationTool, eq(stationTool.stationId, station.id))
          .where(among)
          .orderBy(stationTool.position),
      () =>
        context.db
          .select({ ...ofLine, part: stationSkill })
          .from(line)
          .leftJoin(station, eq(station.lineId, line.id))
          .leftJoin(stationSkill, eq(stationSkill.stationId, station.id))
          .where(among)
          .orderBy(stationSkill.position),
      () =>
        context.db
          .select({ ...ofLine, part: lineReaction })
          .from(line)
          .leftJoin(lineReaction, eq(lineReaction.lineId, line.id))
          .where(among)
          .orderBy(lineReaction.happening, lineReaction.fromStationId),
      () =>
        context.db
          .select({ ...ofLine, part: lineRepository })
          .from(line)
          .leftJoin(lineRepository, eq(lineRepository.lineId, line.id))
          .where(among)
          .orderBy(lineRepository.repository),
    );

  return { stations, routes, tools, skills, reactions, repositories };
};

const lineAssembler = ({
  stations,
  routes,
  tools,
  skills,
  reactions,
  repositories,
}: LineParts): ((row: LineRow) => Line) => {
  const ways: Ways = {
    routes: grouped(routes, (row) => row.toStationId),
    tools: grouped(tools, (row) => row.tool),
    skills: grouped(skills, (row) => row.skill),
  };

  return (row) =>
    toLine(
      row,
      stations.filter((each) => each.lineId === row.id),
      ways,
      reactions
        .filter((each) => each.lineId === row.id)
        .map((each) =>
          Reaction.of({
            happening: Happening.of(each.happening),
            from: nonEmpty(each.fromStationId)
              ? StationId.of(each.fromStationId)
              : null,
            to: StationId.of(each.toStationId),
          }),
        ),
      repositories
        .filter((each) => each.lineId === row.id)
        .map((each) =>
          LineRepositoryConfig.of(Repository.of(each.repository), {
            image: nonEmpty(each.image) ? RunnerImage.of(each.image) : null,
            setup: nonEmpty(each.setup) ? RepositorySetup.of(each.setup) : null,
          }),
        ),
    );
};

// Reads the rows that are asked for, or those of them that the condition names too.
type ReadRows = (among?: SQL) => Promise<readonly LineRow[]>;

const MOST_READS = 5;

const NO_PARTS: LineParts = {
  stations: [],
  routes: [],
  tools: [],
  skills: [],
  reactions: [],
  repositories: [],
};

const idsOf = (rows: readonly LineRow[]): string[] =>
  rows.map((each) => each.id);

const partsWithin = (
  found: PartRows,
  lineIds: ReadonlySet<string>,
): LineParts => {
  const within = <Part>(rows: readonly PartRow<Part>[]): Part[] =>
    rows.flatMap(({ lineId, part }) =>
      part !== null && lineIds.has(lineId) ? [part] : [],
    );

  return {
    stations: within(found.stations),
    routes: within(found.routes),
    tools: within(found.tools),
    skills: within(found.skills),
    reactions: within(found.reactions),
    repositories: within(found.repositories),
  };
};

// The version of a line that each of the queries met, undefined where the line was gone.
const versionsMetIn = (
  found: PartRows,
): ((lineId: string) => (number | undefined)[]) => {
  const met = Object.values(found).map(
    (rows: readonly PartRow<unknown>[]) =>
      new Map(rows.map(({ lineId, version }) => [lineId, version])),
  );

  return (lineId) => met.map((versions) => versions.get(lineId));
};

const together = (one: LineParts, other: LineParts): LineParts => ({
  stations: [...one.stations, ...other.stations],
  routes: [...one.routes, ...other.routes],
  tools: [...one.tools, ...other.tools],
  skills: [...one.skills, ...other.skills],
  reactions: [...one.reactions, ...other.reactions],
  repositories: [...one.repositories, ...other.repositories],
});

interface ReadLines {
  // In the order they were first read in.
  readonly rows: readonly LineRow[];
  readonly parts: LineParts;
  // Those that were saved during each of their reads.
  readonly changing: readonly LineRow[];
}

// The rows and their parts are read one after the other, so a line that is saved or deleted in between comes with the parts of another version, or with none. Every save raises the version of a line: one whose version all the queries for its parts met is kept, one that is gone for any of them is left out, and only the others are read again. Each line is whole, but the list is not one moment: its lines can be from different reads.
const linesWithParts = async (
  context: DrizzleContext,
  read: ReadRows,
): Promise<ReadLines> => {
  let reading = await read();
  let parts = NO_PARTS;
  const order = idsOf(reading);
  const kept = new Map<string, LineRow>();

  for (let reads = 1; reading.length > 0; reads += 1) {
    const found = await partRowsOf(context, idsOf(reading));
    const versionsOf = versionsMetIn(found);
    const whole = reading.filter((each) =>
      versionsOf(each.id).every((version) => version === each.version),
    );
    const changed = reading.filter((each) => {
      const versions = versionsOf(each.id);

      return (
        !versions.includes(undefined) &&
        versions.some((version) => version !== each.version)
      );
    });

    parts = together(parts, partsWithin(found, new Set(idsOf(whole))));

    for (const each of whole) {
      kept.set(each.id, each);
    }

    if (changed.length > 0 && reads === MOST_READS) {
      reading = changed;
      break;
    }

    reading =
      changed.length > 0 ? await read(inArray(line.id, idsOf(changed))) : [];
  }

  return {
    rows: order.flatMap((id) => kept.get(id) ?? []),
    parts,
    changing: reading,
  };
};

const settledLines = async (
  context: DrizzleContext,
  read: ReadRows,
): Promise<ReadLines> => {
  const found = await linesWithParts(context, read);

  if (found.changing.length > 0) {
    throw new LinesKeepChangingError(idsOf(found.changing));
  }

  return found;
};

export const linesToAssemble = async (
  context: DrizzleContext,
  read: ReadRows,
): Promise<
  Pick<ReadLines, 'rows' | 'changing'> & {
    readonly lineOf: (row: LineRow) => Line;
  }
> => {
  const { rows, parts, changing } = await linesWithParts(context, read);

  return { rows, changing, lineOf: lineAssembler(parts) };
};

export const hydratedLines = async (
  context: DrizzleContext,
  read: ReadRows,
): Promise<Line[]> => {
  const { rows, parts } = await settledLines(context, read);

  return rows.map(lineAssembler(parts));
};

// What a line keeps under a name that is no repository, as it is stored.
export interface NamelessParts {
  readonly repositories: readonly (typeof lineRepository.$inferSelect)[];
  readonly source: LineRow['source'];
}

// The lines without the repositories whose stored name is none, and those apart, so that a change can put others in their place. A line read like this is not the whole line: never run it, and save it only once all its repositories are written anew.
export const linesToReplace = async (
  context: DrizzleContext,
  read: ReadRows,
): Promise<{ readonly line: Line; readonly nameless: NamelessParts }[]> => {
  const { rows, parts } = await settledLines(context, read);
  const isNamed = ({ repository }: { readonly repository: string }) =>
    Repository.parsed(repository) !== null;
  const lineOf = lineAssembler({
    ...parts,
    repositories: parts.repositories.filter(isNamed),
  });

  return rows.map((row) => {
    const isSourceNamed = !row.source || isNamed(row.source);

    return {
      line: lineOf(isSourceNamed ? row : { ...row, source: null }),
      nameless: {
        repositories: parts.repositories.filter(
          (each) => each.lineId === row.id && !isNamed(each),
        ),
        source: isSourceNamed ? null : row.source,
      },
    };
  });
};
