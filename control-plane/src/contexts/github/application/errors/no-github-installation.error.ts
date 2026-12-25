import { NotConnectedError } from '@shared-kernel/application/errors/not-connected.error';

export class NoGitHubInstallationError extends NotConnectedError {
  constructor() {
    super(
      'Workspace is not connected to GitHub. Please connect it to access repositories.',
    );
    this.name = 'NoGitHubInstallationError';
  }
}
