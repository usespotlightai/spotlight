export const ASSIST_SESSION_SPENT = 'assist.session-spent.v1';

/** The run of a session reported what it cost, so that its orderer can count it. */
export type AssistSessionSpentIntegrationEvent = {
  readonly kind: typeof ASSIST_SESSION_SPENT;
  readonly workspaceId: string;
  readonly purpose: string;
  readonly key: string;
  readonly amount: number;
  readonly currency: string;
};
