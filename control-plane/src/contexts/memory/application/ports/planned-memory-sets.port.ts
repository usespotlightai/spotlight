/** One scope of a team's memories as a plan leaves it: its files by name, or none when the plan removes its set. */
export interface PlannedMemorySet {
  readonly line: string | null;
  readonly station: string | null;
  readonly files: Readonly<Record<string, string>> | null;
}
