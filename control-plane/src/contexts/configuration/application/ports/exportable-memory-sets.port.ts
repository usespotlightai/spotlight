import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const EXPORTABLE_MEMORY_SETS = Symbol('EXPORTABLE_MEMORY_SETS');

/** A team's memory set as Terraform declares it: where it applies, the folder it sends, and its files by name. */
export interface ExportableMemorySet {
  readonly id: string;
  readonly teamId: TeamId;
  readonly line: string | null;
  readonly station: string | null;
  readonly source: {
    readonly repository: string;
    readonly path: string;
  } | null;
  readonly files: Readonly<Record<string, string>>;
}

export interface ExportableMemorySetsPort {
  withId(id: string): Promise<ExportableMemorySet | null>;

  ofTeam(teamId: TeamId): Promise<readonly ExportableMemorySet[]>;
}
