import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const SEARCH_NOTICES = Symbol('REPLAYS_SEARCH_NOTICES');

export interface StationNotice {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly about: string;
  readonly headline: string;
  readonly points: readonly string[];
}

export interface SearchNotice extends StationNotice {
  readonly searchId: SearchId;
  readonly addressee: UserId | null;
  readonly pullRequest: string | null;
}

// Which station advice a notice is, to end it.
export type StationNoticeKey = Pick<
  StationNotice,
  'teamId' | 'stationId' | 'about'
>;

export interface SearchNoticesPort {
  notify(notice: SearchNotice): Promise<void>;

  advise(notice: StationNotice): Promise<void>;

  // Advice that stays until its cause ends; raised again if it comes back after it ended.
  adviseUntilEnded(notice: StationNotice, since: Date): Promise<void>;

  endAdvice(key: StationNoticeKey, at: Date): Promise<void>;
}
