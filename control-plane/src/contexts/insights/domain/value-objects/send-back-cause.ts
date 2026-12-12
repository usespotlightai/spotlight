// Why the send-back that brought a run's work back was no failure of the run, as maintenance reads its corrections (R11-P3-34): the base moved under it, the team took it back, or the run stopped outside its station.
export const SEND_BACK_CAUSES = [
  'base-moved',
  'retracted',
  'infrastructure-stop',
] as const;

export type SendBackCause = (typeof SEND_BACK_CAUSES)[number];
