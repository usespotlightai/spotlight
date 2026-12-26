import type { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type {
  MemoryProposal,
  TeamFirst,
} from '@memory/domain/entities/memory-proposal.entity';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { slugify } from '@shared-kernel/domain/value-objects/identifier-shapes';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

const LONGEST_DRAFTED_NAME = 60;

const FALLBACK_NAME = 'memory';

/** One file a drafting writes into a memory set's folder, or deletes from it to forget a memory. */
interface DraftedFile {
  readonly proposal: MemoryProposal;
  readonly set: MemorySet;
  readonly name: MemoryName;
  readonly folder: string;
  readonly path: string;
  readonly deletes: boolean;
}

/** What else shares the folders a drafting writes into. */
export interface SharedFolders {
  /** The memory sets that send them, of any team. */
  readonly sets: readonly MemorySet[];
  /** The proposals written into them, of any task, settled or not. */
  readonly written: readonly MemoryProposal[];
}

/** What one pull request of a repository should hold. */
export interface RepositoryDraft {
  readonly repository: Repository;
  readonly files: readonly DraftedFile[];
}

const writableSource = (set: MemorySet): MemorySetSource | null =>
  set.writable && !set.isDeleted ? set.source : null;

const placedFor = (proposal: MemoryProposal, set: MemorySet): boolean => {
  const { scope } = proposal;
  const { place } = set;

  if (!set.teamId.equals(scope.teamId)) {
    return false;
  }

  if (place.stationId !== null) {
    return scope.stationId !== null && place.stationId.equals(scope.stationId);
  }

  if (place.lineId !== null) {
    return scope.lineId !== null && place.lineId.equals(scope.lineId);
  }

  return true;
};

const SPECIFICITY = { station: 2, line: 1, team: 0 } as const;

/** The memory set a new memory is written to: the most specific writable one where its scope applies. */
export const targetOf = (
  proposal: MemoryProposal,
  sets: readonly MemorySet[],
): MemorySet | null =>
  sets
    .filter(
      (each) => writableSource(each) !== null && placedFor(proposal, each),
    )
    .sort(
      (one, other) =>
        SPECIFICITY[other.place.level] - SPECIFICITY[one.place.level],
    )[0] ?? null;

/** The memory set that holds the memory a proposal forgets, and its name there. */
export const holderOf = (
  proposal: MemoryProposal,
  sets: readonly MemorySet[],
): { set: MemorySet; name: MemoryName } | null => {
  const key = proposal.forgets?.key;

  if (!key) {
    return null;
  }

  const set = sets.find(
    (each) =>
      each.teamId.equals(proposal.scope.teamId) &&
      each.place.sameKeys({ line: key.line, station: key.station }) &&
      each.standing(key.name) !== null,
  );

  return set ? { set, name: key.name } : null;
};

/** What became of the memory a proposal forgets, or null while it stands as the person who accepted it saw it. */
export const teamFirst = (
  proposal: MemoryProposal,
  sets: readonly MemorySet[],
): TeamFirst | null => {
  if (!proposal.forgets) {
    return null;
  }

  const holder = holderOf(proposal, sets);
  const memory = holder?.set.standing(holder.name);

  if (!memory) {
    return 'removed';
  }

  return proposal.says(memory.file) ? null : 'changed';
};

export const draftedName = (
  body: string,
  taken: ReadonlySet<string>,
): MemoryName => {
  const base =
    slugify(body.split(/\s+/).slice(0, 8).join(' '))
      .slice(0, LONGEST_DRAFTED_NAME)
      .replace(/-+$/g, '') || FALLBACK_NAME;
  let name = base;

  for (let suffix = 2; taken.has(name); suffix += 1) {
    name = `${base}-${suffix}`;
  }

  return MemoryName.of(name);
};

/** Where a proposal is written: a file of a writable memory set, or nowhere Spotlight may write. */
export type MemoryPlacement =
  | {
      readonly kind: 'writable';
      readonly proposal: MemoryProposal;
      readonly set: MemorySet;
      readonly source: MemorySetSource;
      readonly name: MemoryName;
    }
  | { readonly kind: 'unwritable'; readonly proposal: MemoryProposal };

const placedSetOf = (
  proposal: MemoryProposal,
  sets: readonly MemorySet[],
): { set: MemorySet; name: MemoryName | null } | null => {
  const { written } = proposal;

  if (proposal.forgets) {
    return holderOf(proposal, sets);
  }

  if (written) {
    const set = sets.find((each) => each.id.equals(written.setId));

    return set
      ? { set, name: proposal.writtenIn(set) ? written.name : null }
      : null;
  }

  const target = targetOf(proposal, sets);

  return target ? { set: target, name: null } : null;
};

/** The names no new memory of a folder may take: those its memory sets hold, and those reserved until applied. */
const takenIn = (
  source: MemorySetSource,
  sets: readonly MemorySet[],
  written: readonly MemoryProposal[],
): Set<string> => {
  const sending = sets.filter((each) => each.source?.equals(source));

  return new Set([
    ...sending.flatMap((each) => each.memories.map(({ name }) => name.value)),
    ...written.flatMap((each) =>
      each.written &&
      each.reservesName &&
      sending.some((set) => each.writtenIn(set))
        ? [each.written.name.value]
        : [],
    ),
  ]);
};

/**
 * Places proposals, in order, as files of the writable memory sets they belong in. A proposal written before keeps
 * its name while its memory set sends the folder it was written into. A new one, or one whose set moved to another
 * folder, is named after its first words, unlike any other file of its folder, whichever memory set sends it: one a
 * set holds, one a proposal of any task keeps until it is applied, and one an earlier proposal here took. A proposal
 * with no writable set is unwritable: it waits to be copied by hand.
 */
export const placementsOf = (
  proposals: readonly MemoryProposal[],
  sets: readonly MemorySet[],
  shared: SharedFolders,
): readonly MemoryPlacement[] => {
  const folders: { source: MemorySetSource; taken: Set<string> }[] = [];
  const takenAt = (source: MemorySetSource): Set<string> => {
    const known = folders.find((each) => each.source.equals(source));

    if (known) {
      return known.taken;
    }

    const taken = takenIn(
      source,
      [...sets, ...shared.sets],
      [...proposals, ...shared.written],
    );

    folders.push({ source, taken });

    return taken;
  };

  return proposals.map((proposal): MemoryPlacement => {
    const placed = placedSetOf(proposal, sets);
    const source = placed ? writableSource(placed.set) : null;

    if (!placed || !source) {
      return { kind: 'unwritable', proposal };
    }

    const taken = takenAt(source);
    const name = placed.name ?? draftedName(proposal.body.value, taken);

    taken.add(name.value);

    return { kind: 'writable', proposal, set: placed.set, source, name };
  });
};

/** Groups the writable placements into one pull request per repository. */
export const draftsOf = (
  placements: readonly MemoryPlacement[],
): readonly RepositoryDraft[] =>
  placements.reduce<RepositoryDraft[]>((drafts, placement) => {
    if (placement.kind !== 'writable') {
      return drafts;
    }

    const { proposal, set, source, name } = placement;
    const file: DraftedFile = {
      proposal,
      set,
      name,
      folder: source.path,
      path: source.fileOf(name.value),
      deletes: proposal.forgets !== null,
    };
    const found = drafts.find((each) =>
      each.repository.equals(source.repository),
    );

    return found
      ? drafts.map((each) =>
          each === found ? { ...each, files: [...each.files, file] } : each,
        )
      : [...drafts, { repository: source.repository, files: [file] }];
  }, []);
