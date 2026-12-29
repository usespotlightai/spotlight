import {
  aHost,
  HOST_ID,
  STARTED_AT,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { aSandbox } from '@runners/domain/aggregates/sandbox.fake-spec';
import { hostCanBeAdded } from '@runners/domain/services/host-arrivals';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('run_1');
const later = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);
const working = (input: { hostId?: HostId; workspaceId?: WorkspaceId } = {}) =>
  aSandbox({
    workspaceId: aHost().workspaceId,
    hostId: HOST_ID,
    at: STARTED_AT,
    ...input,
  });
const archiving = working()
  .holdArchiveOf(RUN, 1, STARTED_AT)
  .releaseRun(RUN, STARTED_AT);
const stopping = aHost({ stopping: true });

describe('hostCanBeAdded', () => {
  it('takes in every host that does not stop', () => {
    expect(hostCanBeAdded(aHost(), [], STARTED_AT)).toBe(true);
  });

  it('takes in a host that stops while a run works in a sandbox on it', () => {
    expect(hostCanBeAdded(stopping, [working()], later(3_600_000))).toBe(true);
  });

  it('takes in a host that stops while an archive is being saved, until nobody renewed that for two minutes', () => {
    expect(hostCanBeAdded(stopping, [archiving], later(119_999))).toBe(true);
    expect(hostCanBeAdded(stopping, [archiving], later(120_000))).toBe(false);
  });

  it('takes in no host that stops for a sandbox that is idle or gone, or on another host or in another workspace', () => {
    for (const none of [
      [],
      [working().releaseRun(RUN, STARTED_AT)],
      [working().lost(STARTED_AT)],
      [working({ hostId: HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHOTH') })],
      [working({ workspaceId: WorkspaceId.of('ws_other') })],
    ]) {
      expect(hostCanBeAdded(stopping, none, later(1_000))).toBe(false);
    }
  });
});
