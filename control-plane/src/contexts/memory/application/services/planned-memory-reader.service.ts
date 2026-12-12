import type { LinesPort, TeamLine } from '@memory/application/ports/lines.port';
import type { MemorySetCompilerPort } from '@memory/application/ports/memory-set-compiler.port';
import type { PlannedMemorySet } from '@memory/application/ports/planned-memory-sets.port';
import type { LeasedRun } from '@memory/application/ports/work.port';
import type { NamedMemoryFile } from '@memory/domain/aggregates/memory-set.aggregate';
import {
  PlannedMemories,
  type PlannedScope,
} from '@memory/domain/value-objects/planned-memories.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface PlannedPlace {
  readonly teamId: TeamId;
  readonly workspaceId: WorkspaceId;
  readonly standingFrom: Date | null;
}

const placeOf = (
  set: PlannedMemorySet,
  lines: readonly TeamLine[],
): PlannedScope['at'] => {
  if (set.line === null) {
    return { lineId: null, stationId: null };
  }

  const line = lines.find((each) => each.key === set.line);

  if (!line) {
    return null;
  }
  if (set.station === null) {
    return { lineId: line.id, stationId: null };
  }

  const station = line.stations.find((each) => each.key === set.station);

  return station ? { lineId: line.id, stationId: station.id } : null;
};

/** Reads the memory sets a plan changes into the memories a candidate's runs get in place of those that stand. */
export class PlannedMemoryReader {
  constructor(
    private readonly compiler: MemorySetCompilerPort,
    private readonly lines: LinesPort,
    private readonly clock: ClockPort,
  ) {}

  problemsIn(
    sets: readonly PlannedMemorySet[],
  ): readonly ConfigurationProblem[] {
    return sets.flatMap((set, index) => {
      const compiled = this.compiled(set);

      return compiled.ok
        ? []
        : compiled.problems.map((problem) =>
            ConfigurationProblem.of({
              path: problem.path,
              at: FieldPath.of(['changed', 'memories', index]).to(
                ...problem.field.segments,
              ),
              reason: problem.reason,
              severity: problem.severity,
            }),
          );
    });
  }

  ofRun(run: LeasedRun): Promise<PlannedMemories> {
    return this.of(
      {
        teamId: run.teamId,
        workspaceId: run.workspaceId,
        standingFrom: run.asOf,
      },
      run.plannedMemories,
    );
  }

  async of(
    place: PlannedPlace,
    sets: readonly PlannedMemorySet[],
  ): Promise<PlannedMemories> {
    if (sets.length === 0) {
      return PlannedMemories.none();
    }

    const lines = await this.lines.ofTeam(place.teamId);

    return PlannedMemories.of({
      teamId: place.teamId,
      workspaceId: place.workspaceId,
      standingFrom: place.standingFrom ?? this.clock.now(),
      scopes: sets.map((set) => ({
        line: set.line,
        station: set.station,
        files: set.files && this.filesOf(set),
        at: placeOf(set, lines),
      })),
    });
  }

  private filesOf(set: PlannedMemorySet): readonly NamedMemoryFile[] {
    const compiled = this.compiled(set);

    if (!compiled.ok) {
      throw new InconsistentStateError(
        'planned memory set',
        'holds files its replay check would have refused',
      );
    }

    return compiled.files;
  }

  private compiled(set: PlannedMemorySet) {
    return this.compiler.compile({
      line: set.line,
      station: set.station,
      source: null,
      files: set.files ?? {},
    });
  }
}
