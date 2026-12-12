import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const TEAM_MEMORIES = Symbol('TEAM_MEMORIES');

export interface TouchedFile {
  readonly repository: Repository;
  readonly path: string;
}

export interface BriefedContext {
  readonly teamId: TeamId;
  readonly lineId: string | null;
  readonly stationId: string | null;
  readonly repositories: readonly Repository[];
}

export interface BriefingContext extends BriefedContext {
  readonly about: string;
  touched(): Promise<readonly TouchedFile[]>;
}

/** A memory as a run was briefed with it: the revision of its file that stood then, its key and its text. */
export interface BriefedMemory {
  readonly id: string;
  readonly key: string;
  readonly body: string;
}

interface OmittedMemory {
  readonly id: string;
  readonly key: string;
}

export interface MemoryFolder {
  readonly path: string;
  readonly guide: string;
}

export interface BriefingSelection {
  readonly briefed: readonly BriefedMemory[];
  readonly omitted: readonly OmittedMemory[];
  readonly folder: MemoryFolder | null;
}

export const NOTHING_REMEMBERED: BriefingSelection = {
  briefed: [],
  omitted: [],
  folder: null,
};

export interface TeamMemoriesPort {
  forBriefing(place: BriefingContext): Promise<BriefingSelection>;
}
