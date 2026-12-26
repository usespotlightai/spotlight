import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';

// What the deployment sets up for every workspace: the platform egress, the provisioner of the platform pool, whether a platform pool that Spotlight adds starts disabled, takes runs that use secrets and names an egress, whether a settings page lets a workspace turn that pool on and off, and the images that pool runs (null: any image).
export interface PlatformSetup {
  readonly platformEgressSet: boolean;
  readonly platformPoolSet: boolean;
  readonly platformPoolStartsDisabled: boolean;
  readonly platformPoolStartsAllowingSecrets: boolean;
  readonly platformPoolEgressSet: boolean;
  readonly platformPoolSelfService: boolean;
  readonly platformImages: readonly RunnerImage[] | null;
}
