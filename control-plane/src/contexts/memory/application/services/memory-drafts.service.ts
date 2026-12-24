import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { MemoryDraftDto } from '@memory/application/dto/memory-review.dto';
import type { LinesPort, TeamLine } from '@memory/application/ports/lines.port';
import {
  type HclPlace,
  memoryHcl,
} from '@memory/application/rendering/memory-hcl';
import { placementsIn } from '@memory/application/services/memory-placements';
import type { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import {
  draftedName,
  holderOf,
  type MemoryPlacement,
} from '@memory/domain/services/memory-drafting';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { PlaceKeys } from '@memory/domain/value-objects/memory-set-place.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

/** What the drafts of one team's proposals are written against: its key, memory sets and lines. */
export interface DraftingTeam {
  readonly teamId: TeamId;
  readonly key: string;
  readonly sets: readonly MemorySet[];
  readonly lines: readonly TeamLine[];
}

const placeKeysOf = (
  proposal: MemoryProposal,
  lines: readonly TeamLine[],
): PlaceKeys => {
  const { lineId, stationId } = proposal.scope;
  const line = lines.find((each) => lineId !== null && each.id.equals(lineId));
  const station = line?.stations.find(
    (each) => stationId !== null && each.id.equals(stationId),
  );

  return { line: line?.key ?? null, station: station?.key ?? null };
};

const hclPlaceOf = (teamKey: string, keys: PlaceKeys): HclPlace => ({
  teamKey,
  line: keys.line,
  station: keys.station,
});

/** The folder a proposal's file is in: the one it was written into, and once applied the one its memory set sends. */
const folderOf = (
  { stage, written }: MemoryProposal,
  set: MemorySet,
): MemorySetSource | null =>
  !written ||
  written.folder === null ||
  (stage.kind === 'merged' && stage.applied)
    ? set.source
    : MemorySetSource.of({
        repository: written.repository.value,
        path: written.folder,
      });

const draftIn = (
  set: MemorySet,
  name: MemoryName,
  text: string,
  teamKey: string,
  source = set.source,
): MemoryDraftDto => ({
  key: set.keyOf(name).value,
  folder: source && {
    repository: source.repository.value,
    path: source.path,
  },
  file: source?.fileOf(name.value) ?? null,
  text,
  hcl: memoryHcl(
    hclPlaceOf(teamKey, { line: set.place.line, station: set.place.station }),
    name.value,
    true,
  ),
  writable: set.writable,
});

export class MemoryDrafts {
  constructor(
    private readonly teams: TeamDirectoryPort,
    private readonly sets: MemorySetRepository,
    private readonly lines: LinesPort,
    private readonly proposals: MemoryProposalSetRepository,
  ) {}

  async teamOf(teamId: TeamId): Promise<DraftingTeam> {
    const [team, sets, lines] = await Promise.all([
      this.teams.find(teamId),
      this.sets.ofTeam(teamId),
      this.lines.ofTeam(teamId),
    ]);

    return { teamId, key: team?.key ?? teamId.value, sets, lines };
  }

  /** Places the shown proposals of a set the way its drafting does, after what the drafting writes. */
  async placementsOf(
    set: MemoryProposalSet,
    shown: readonly MemoryProposal[],
    teams: readonly DraftingTeam[],
  ): Promise<readonly MemoryPlacement[]> {
    return placementsIn(
      { proposals: this.proposals, sets: this.sets },
      set,
      teams.flatMap((each) =>
        each.sets.filter((one) => one.workspaceId.equals(set.workspaceId)),
      ),
      shown,
    );
  }

  /**
   * Where a proposal is written, or where the next drafting would write one that is not, and what to copy when
   * Spotlight cannot write it.
   */
  draftOf(
    proposal: MemoryProposal,
    team: DraftingTeam,
    placement: MemoryPlacement | undefined,
  ): MemoryDraftDto {
    const text = proposal.forgets
      ? ''
      : MemoryFile.render({ body: proposal.body, scope: proposal.scope });

    const { written } = proposal;
    const writtenSet = written
      ? team.sets.find((each) => each.id.equals(written.setId))
      : undefined;

    if (written && writtenSet) {
      return draftIn(
        writtenSet,
        written.name,
        text,
        team.key,
        folderOf(proposal, writtenSet),
      );
    }

    if (placement?.kind === 'writable') {
      return draftIn(placement.set, placement.name, text, team.key);
    }

    const held = holderOf(proposal, team.sets);

    if (held) {
      return draftIn(held.set, held.name, text, team.key);
    }

    const target = team.sets.find((each) =>
      each.place.sameKeys(placeKeysOf(proposal, team.lines)),
    );

    if (target) {
      return draftIn(
        target,
        written?.name ??
          draftedName(
            proposal.body.value,
            new Set(target.memories.map((each) => each.name.value)),
          ),
        text,
        team.key,
      );
    }

    const keys = placeKeysOf(proposal, team.lines);
    const name =
      proposal.forgets?.key.name ??
      written?.name ??
      draftedName(proposal.body.value, new Set());

    return {
      key: MemoryKey.of({ ...keys, name }).value,
      folder: null,
      file: null,
      text,
      hcl: memoryHcl(hclPlaceOf(team.key, keys), name.value, false),
      writable: false,
    };
  }
}
