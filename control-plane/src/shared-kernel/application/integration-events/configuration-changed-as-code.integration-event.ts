export const CONFIGURATION_CHANGED_AS_CODE =
  'identity.configuration-changed-as-code.v1';

export type ConfigurationChangedAsCodeIntegrationEvent = {
  readonly kind: typeof CONFIGURATION_CHANGED_AS_CODE;
  readonly workspaceId: string;
};
