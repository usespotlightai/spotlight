interface ProposalBlockerView {
  readonly taskId: string;
  readonly title: string;
}

export interface ProposalView {
  readonly lineId: string;
  readonly lineName: string | null;
  readonly stationId: string;
  readonly stationName: string | null;
  readonly stationColor: string | null;
  readonly stationPosition: number | null;
  readonly stationCount: number | null;
  readonly title: string;
  readonly description: string | null;
  readonly state: string;
  readonly taskId: string | null;
  readonly blockedBy: readonly number[];
  readonly blockedByTasks: readonly ProposalBlockerView[];
  readonly replacedBy: number | null;
  readonly dismissedBecause: string | null;
}
