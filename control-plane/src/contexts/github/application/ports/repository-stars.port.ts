import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const REPOSITORY_STARS = Symbol('GITHUB_REPOSITORY_STARS');

export const STAR_READS = ['starred', 'not-starred', 'unknown'] as const;

export type StarRead = (typeof STAR_READS)[number];

export interface RepositoryStarsPort {
  readOf(userId: UserId, repository: string): Promise<StarRead>;
  star(userId: UserId, repository: string): Promise<StarRead>;
}
