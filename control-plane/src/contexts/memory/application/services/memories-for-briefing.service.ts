import type { MemoryRelevancePort } from '@memory/application/ports/memory-relevance.port';
import type { MemoryUsesPort } from '@memory/application/ports/memory-uses.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import { folderGuideAt } from '@memory/application/rendering/memory-folder-layout';
import type { ApplicableMemories } from '@memory/application/services/applicable-memories.service';
import type { PlannedMemoryReader } from '@memory/application/services/planned-memory-reader.service';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import {
  type BriefingChoice,
  selectForBriefing,
} from '@memory/domain/services/briefing-selection';
import {
  laysOutFolder,
  MEMORY_FOLDER,
} from '@memory/domain/services/memory-folder';
import { BriefingAbout } from '@memory/domain/value-objects/briefing-about.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { LOOKED_UP } from '@memory/domain/value-objects/memory-use';
import { PlannedMemories } from '@memory/domain/value-objects/planned-memories.vo';
import type { RunContext } from '@memory/domain/value-objects/run-context';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type {
  MemoriesBriefedBeforePort,
  NamedMemory,
  PlannedBriefing,
} from '@work/application/ports/memories-briefed-before.port';
import type {
  BriefedContext,
  BriefingContext,
  BriefingSelection,
  MemoryFolder,
  TeamMemoriesPort,
  TouchedFile,
} from '@work/application/ports/team-memories.port';

const pathOf = (raw: string): MemoryPath | null => {
  try {
    return MemoryPath.of(raw);
  } catch (error) {
    if (error instanceof InvalidMemoryError) {
      return null;
    }
    throw error;
  }
};

const touchedPaths = (touched: readonly TouchedFile[]) =>
  touched.flatMap((each) => {
    const path = pathOf(each.path);
    return path ? [{ repository: each.repository, path }] : [];
  });

const contextOf = (briefing: BriefedContext): RunContext => ({
  teamId: briefing.teamId,
  lineId: briefing.lineId === null ? null : LineId.of(briefing.lineId),
  stationId:
    briefing.stationId === null ? null : StationId.of(briefing.stationId),
  repositories: briefing.repositories,
});

const folderAt = (
  runContext: RunContext,
  counted: {
    readonly applying: number;
    readonly briefed: number;
    readonly elsewhere: number;
  },
): MemoryFolder | null =>
  laysOutFolder(counted)
    ? {
        path: MEMORY_FOLDER,
        guide: folderGuideAt(runContext, {
          elsewhere: counted.elsewhere > 0,
        }),
      }
    : null;

export class MemoriesForBriefing
  implements TeamMemoriesPort, MemoriesBriefedBeforePort
{
  constructor(
    private readonly applicable: ApplicableMemories,
    private readonly relevance: MemoryRelevancePort,
    private readonly uses: MemoryUsesPort,
    private readonly standing: StandingMemoriesPort,
    private readonly planned: PlannedMemoryReader,
  ) {}

  async again(
    briefing: BriefedContext,
    chosen: {
      readonly briefed: readonly NamedMemory[];
      readonly omitted: readonly NamedMemory[];
    },
    asOf: Date,
    planned: PlannedBriefing | null,
  ): Promise<BriefingSelection> {
    const runContext = contextOf(briefing);
    const plan = planned
      ? await this.planned.of(
          {
            teamId: briefing.teamId,
            workspaceId: planned.workspaceId,
            standingFrom: asOf,
          },
          planned.memories,
        )
      : PlannedMemories.none();
    const stored = await this.standing.withRevisions(
      chosen.briefed.map((each) => MemoryRevisionId.of(each.id)),
    );
    const applying = await this.applicable.at(runContext, asOf, plan);
    const laidOut = await this.applicable.laidOut(runContext, asOf, plan);
    const kept = chosen.briefed.flatMap((each) => {
      const memory = stored.find((one) => one.revisionId.value === each.id);

      return memory &&
        memory.isTeams(briefing.teamId) &&
        !plan.replaces(memory.key)
        ? [memory]
        : [];
    });
    const added =
      planned && !plan.isEmpty
        ? await this.plannedChoice(
            applying.filter((each) => plan.isPlanned(each)),
            { ...planned, runContext },
            kept,
          )
        : { briefed: [], omitted: [] };
    const briefed = [...kept, ...added.briefed];

    return {
      briefed: briefed.map((memory) => ({
        id: memory.revisionId.value,
        key: memory.key.value,
        body: memory.body.value,
      })),
      omitted: [
        ...chosen.omitted
          .filter(
            (each) => plan.isEmpty || !plan.replaces(MemoryKey.parse(each.key)),
          )
          .map((each) => ({ id: each.id, key: each.key })),
        ...added.omitted.map((each) => ({
          id: each.revisionId.value,
          key: each.key.value,
        })),
      ],
      folder: folderAt(runContext, {
        applying: applying.length,
        briefed: briefed.length,
        elsewhere: laidOut.length - applying.length,
      }),
    };
  }

  private async plannedChoice(
    planned: readonly StandingMemory[],
    about: {
      readonly about: string;
      readonly runContext: RunContext;
      touched(): Promise<readonly TouchedFile[]>;
    },
    kept: readonly StandingMemory[],
  ): Promise<BriefingChoice> {
    const ranks = await this.relevance.rankTexts(
      planned.map((each) => each.body.value),
      BriefingAbout.of(about.about),
    );
    const touched = planned.some((each) => each.scope.paths.length > 0)
      ? await about.touched()
      : [];

    return selectForBriefing(
      planned.map((memory, index) => ({
        memory,
        rank: ranks[index] ?? 0,
        recalled: 0,
      })),
      { ...about.runContext, touched: touchedPaths(touched) },
      {
        count: kept.length,
        length: kept.reduce((sum, each) => sum + each.body.length, 0),
      },
    );
  }

  async forBriefing(briefing: BriefingContext): Promise<BriefingSelection> {
    const runContext = contextOf(briefing);
    const applying = await this.applicable.at(runContext);
    const laidOut = await this.applicable.laidOut(runContext);
    const ids = applying.map((each) => each.revisionId);
    const touched = applying.some((each) => each.scope.paths.length > 0)
      ? await briefing.touched()
      : ([] as readonly TouchedFile[]);
    const ranks = await this.relevance.rank(
      ids,
      BriefingAbout.of(briefing.about),
    );
    const recalled = await this.uses.runsUsing(ids, LOOKED_UP);

    const chosen = selectForBriefing(
      applying.map((memory) => ({
        memory,
        rank: ranks.get(memory.revisionId.value) ?? 0,
        recalled: recalled.get(memory.revisionId.value) ?? 0,
      })),
      { ...runContext, touched: touchedPaths(touched) },
    );

    return {
      briefed: chosen.briefed.map((each) => ({
        id: each.revisionId.value,
        key: each.key.value,
        body: each.body.value,
      })),
      omitted: chosen.omitted.map((each) => ({
        id: each.revisionId.value,
        key: each.key.value,
      })),
      folder: folderAt(runContext, {
        applying: applying.length,
        briefed: chosen.briefed.length,
        elsewhere: laidOut.length - applying.length,
      }),
    };
  }
}
