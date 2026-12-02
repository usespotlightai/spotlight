import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ConfigDrift, type RanOn } from '@work/domain/services/config-drift';
import {
  lineMapOf,
  repositoryOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { describe, expect, it } from 'vitest';

const HERE = StationId.of('station_1');

const lineWith = (input: {
  image?: string;
  setup?: string | null;
  prompt?: string | null;
}) =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationOf({
        id: StationId.of('station_0'),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        kind: 'backlog',
      }),
      stationOf({
        id: HERE,
        key: StationKey.of('implementation'),
        name: StationName.of('Implementation'),
        position: 1,
        harness: HarnessId.of('dev'),
        agentPrompt: input.prompt ?? 'Build it.',
      }),
      stationOf({
        id: StationId.of('station_9'),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 2,
        kind: 'completed',
      }),
    ],
    repositories: [
      repositoryOf(Repository.of('acme/api'), {
        setup: input.setup === undefined ? 'npm ci' : input.setup,
        image: RunnerImage.of(input.image ?? 'ghcr.io/acme/runner:1'),
      }),
    ],
  });

const RAN_ON: RanOn = {
  image: 'ghcr.io/acme/runner:1',
  repositories: [{ name: 'api', setup: 'npm ci' }],
  prompt: 'Build it.',
};

describe('ConfigDrift', () => {
  it('finds nothing when the line is configured as the run started on it', () => {
    expect(ConfigDrift.since(RAN_ON, lineWith({}), HERE)).toEqual([]);
  });

  it('names the image when the line now runs in another one', () => {
    expect(
      ConfigDrift.since(
        RAN_ON,
        lineWith({ image: 'ghcr.io/acme/runner-python:1' }),
        HERE,
      ),
    ).toEqual(['image']);
  });

  it('names the setup and the prompt when those changed', () => {
    expect(
      ConfigDrift.since(
        RAN_ON,
        lineWith({
          setup: 'uv sync --frozen',
          prompt: 'Build it, with tests.',
        }),
        HERE,
      ),
    ).toEqual(['setup', 'prompt']);
  });

  it('finds nothing for a station the line no longer has', () => {
    expect(
      ConfigDrift.since(
        RAN_ON,
        lineWith({ image: 'ghcr.io/acme/runner:2' }),
        StationId.of('station_gone'),
      ),
    ).toEqual([]);
  });
});
