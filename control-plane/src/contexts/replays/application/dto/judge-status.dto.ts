/** Who judges the team's readings, or why its judging is held: exactly one of the two is set. */
export interface JudgeStatusDto {
  readonly judgedBy: string | null;
  readonly heldBecause: string | null;
}
