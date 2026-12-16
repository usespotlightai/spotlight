export const STATION_ASKS = Symbol('STATION_ASKS');

export interface StationAsksPlace {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly stationId: string;
}

export interface StationAsksRead {
  readonly after: Date;
  readonly until: Date;
  readonly cap: number;
}

export interface StationAskRow {
  readonly taskId: string;
  readonly runId: string;
  readonly position: number;
  readonly askedAt: Date;
  // Where the station sits on its line.
  readonly stationPosition: number;
  // The run suggested closing the task (`--suggest done`).
  readonly suggestsDone: boolean;
  // The person's answer when it is the very next note of the task.
  readonly answer: { readonly position: number; readonly at: Date } | null;
  // The station's first note after that answer: who wrote it, its kind, and the move it made, if any.
  readonly next: {
    readonly runId: string | null;
    readonly kind: string;
    readonly move: {
      readonly by: string;
      // The position on the line of the station it moved the task to; null when that station is gone.
      readonly toPosition: number | null;
    } | null;
  } | null;
}

export interface StationAsks {
  readonly asks: readonly StationAskRow[];
  readonly cut: boolean;
}

export interface StationAsksPort {
  // The asks in words that runs at the station put to a person in the window, the oldest first.
  between(place: StationAsksPlace, read: StationAsksRead): Promise<StationAsks>;
}
