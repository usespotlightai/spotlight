export const SECRET_CHANGED = 'secrets.secret-changed.v1';

// A workspace secret was created, given a new value or setting, or deleted, by its name: a harness that takes it as its key may work again (R11-P3-14).
export type SecretChangedIntegrationEvent = {
  readonly kind: typeof SECRET_CHANGED;
  readonly workspaceId: string;
  readonly name: string;
  readonly action: 'created' | 'updated' | 'deleted';
};
