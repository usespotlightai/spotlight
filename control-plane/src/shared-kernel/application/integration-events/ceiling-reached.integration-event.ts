export const CEILING_REACHED = 'agents.ceiling-reached.v1';

export type CeilingReachedIntegrationEvent = {
  readonly kind: typeof CEILING_REACHED;
  readonly agentId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly name: string;
  // As in 2027-01.
  readonly month: string;
  // In whole US dollars.
  readonly ceiling: number;
  readonly managedBy: 'app' | 'terraform';
};
