import { NotConnectedError } from '@shared-kernel/application/errors/not-connected.error';

export class NoGitHubInstallationError extends NotConnectedError {
  constructor() {
    super('Connect this workspace to GitHub to access repositories.');
    this.name = 'NoGitHubInstallationError';
  }
}
