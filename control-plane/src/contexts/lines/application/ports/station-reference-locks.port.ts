import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const STATION_REFERENCE_LOCKS = Symbol('STATION_REFERENCE_LOCKS');

// Until the transaction ends, no other one changes what the stations, the judge or the hooks of the team name, or deletes what they can name.
export interface StationReferenceLocksPort {
  lock(teamId: TeamId): Promise<void>;
}
