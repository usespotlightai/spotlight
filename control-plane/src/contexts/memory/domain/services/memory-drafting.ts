import type { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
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
  readonly path: string;
  readonly deletes: boolean;
}

/** A file name a memory set's folder holds, or a pull request of another task is about to add there. */
export interface NameInSet {
  readonly setId: MemorySetId;
  readonly name: MemoryName;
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

/**
 * Lays the proposals still waiting out as files of the writable memory sets they belong in, one pull request per
 * repository. A proposal written before keeps its name; a new one is named after its first words, unlike any file
 * of its set and any name another task's open pull request adds there. A proposal with no writable set waits to be
 * copied by hand, so it is left out.
 */
export const draftsOf = (
  pending: readonly MemoryProposal[],
  sets: readonly MemorySet[],
  openElsewhere: readonly NameInSet[],
): readonly RepositoryDraft[] => {
  const taken = new Map<string, Set<string>>(
    sets.map((each) => [
      each.id.value,
      new Set([
        ...each.memories.map((memory) => memory.name.value),
        ...openElsewhere
          .filter((one) => one.setId.equals(each.id))
          .map((one) => one.name.value),
      ]),
    ]),
  );
  const files: DraftedFile[] = [];

  for (const proposal of pending) {
    const written = proposal.written;
    const holder = proposal.forgets
      ? holderOf(proposal, sets)
      : written
        ? (() => {
            const set = sets.find((each) => each.id.equals(written.setId));
            return set ? { set, name: written.name } : null;
          })()
        : null;
    const set =
      holder?.set ?? (proposal.forgets ? null : targetOf(proposal, sets));
    const source = set ? writableSource(set) : null;

    if (!set || !source) {
      continue;
    }

    const names = taken.get(set.id.value) ?? new Set<string>();
    const name = holder?.name ?? draftedName(proposal.body.value, names);

    names.add(name.value);
    taken.set(set.id.value, names);
    files.push({
      proposal,
      set,
      name,
      path: source.fileOf(name.value),
      deletes: proposal.forgets !== null,
    });
  }

  return files.reduce<RepositoryDraft[]>((drafts, file) => {
    const repository = writableSource(file.set)?.repository;

    if (!repository) {
      return drafts;
    }

    const found = drafts.find((each) => each.repository.equals(repository));

    return found
      ? drafts.map((each) =>
          each === found ? { ...each, files: [...each.files, file] } : each,
        )
      : [...drafts, { repository, files: [file] }];
  }, []);
};
