export const REPLAY_LET_GO_OF_SET = 'replays.replay-let-go-of-set.v1';

// A replay let go of its station's replay set. A station that refused a search while the set was in use may take it now.
export type ReplayLetGoOfSetIntegrationEvent = {
  readonly kind: typeof REPLAY_LET_GO_OF_SET;
  readonly workspaceId: string;
  readonly lineId: string;
  readonly stationId: string;
};
