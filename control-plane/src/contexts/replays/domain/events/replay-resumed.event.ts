import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ConfigurationChanged } from '@shared-kernel/domain/events/configuration-changed';
import type { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A paused calibration took up its runs again under a ceiling that pays for the rest.
export class ReplayResumed implements ConfigurationChanged {
  readonly kind = 'replay.resumed';

  constructor(
    readonly replayId: ReplayId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly change: ConfigurationChange,
  ) {}
}
