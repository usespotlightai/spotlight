import { UpstreamRefusalError } from '@shared-kernel/application/errors/upstream-refusal.error';

/** GitHub gives Spotlight no token for an installation, as while its owner has the app suspended. */
export class InstallationRefusedError extends UpstreamRefusalError {
  constructor(status: number) {
    super('GitHub would not mint an installation token', status);
    this.name = 'InstallationRefusedError';
  }
}
