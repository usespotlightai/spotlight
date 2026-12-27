// What only a member of the team or an admin of its workspace may do with what the team learned from its runs, in the words of a refusal.
export const TEAM_ACTIONS = {
  file: 'file its patterns',
  dismiss: 'dismiss its patterns',
  unlink: 'unlink its patterns',
  retract: 'retract or restore its corrections',
  sweep: 'sweep its lines for patterns',
} as const;

export type TeamAction = keyof typeof TEAM_ACTIONS;
