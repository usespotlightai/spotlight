import type {
  PatternAimFound,
  PatternAimsPort,
} from '@replays/application/ports/pattern-aims.port';
import type { SearchedPattern } from '@replays/application/ports/station-search-requests.port';
import type { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import {
  type ImprovingChat,
  TestStationChange,
} from '@replays/application/services/test-station-change.service';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const CHAT: ImprovingChat = {
  workspaceId: WorkspaceId.of('workspace_1'),
  startedBy: UserId.of('user_1'),
  target: {
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    lineKey: 'delivery',
    lineName: 'Delivery',
    stationId: StationId.of('station_1'),
    stationKey: 'build',
    stationName: 'Build',
  },
};

const PATTERN: SearchedPattern = {
  code: '{"mode":"failing-tool-call","failure":"f"}',
  shows: 'The run calls cat on a path that is not there',
  gate: 'yes',
  tasks: ['task_0', 'task_1'],
  runs: [],
};

const INPUTS = {
  line: null,
  station: null,
  mode: null,
  name: 'cd-first',
  hypothesis: 'The runs start in the repository.',
  config: '{"prompt":"cd qa-tidepool first."}',
};

describe('TestStationChange, for a pattern (R7-5)', () => {
  let request: ReturnType<typeof vi.fn<StationChangeTests['request']>>;
  let found: PatternAimFound;
  let change: TestStationChange;

  beforeEach(() => {
    request = vi.fn<StationChangeTests['request']>(async () => ({
      outcome: 'started' as const,
      mode: 'test' as const,
      searchedTasks: 7,
      heldOutTasks: 3,
      iterations: 1,
    }));
    found = { kind: 'found', pattern: PATTERN };

    const aims: PatternAimsPort = {
      ofPattern: async () => found,
      ofPullRequest: async () => null,
    };

    change = new TestStationChange(
      { request },
      { namedStation: async () => null },
      aims,
    );
  });

  it('tests the person’s change on the pattern it fixes', async () => {
    await change.call(CHAT, { ...INPUTS, pattern: 'pattern_1' });

    const [asked] = request.mock.calls[0];

    expect(asked.mode).toBe('test');
    expect(asked.pattern?.shows).toBe(PATTERN.shows);
    expect(asked.pattern?.tasks.map((each) => each.value)).toEqual([
      'task_0',
      'task_1',
    ]);
  });

  it('refuses, in one sentence, a pattern the team does not have, one no replay can show, or a search for one', async () => {
    found = { kind: 'unknown' };

    expect(
      await change.call(CHAT, { ...INPUTS, pattern: 'pattern_1' }),
    ).toMatchObject({ started: false, refusal: 'unknown-pattern' });

    found = { kind: 'not-replayable' };

    expect(
      await change.call(CHAT, { ...INPUTS, pattern: 'pattern_1' }),
    ).toMatchObject({
      started: false,
      refusal: 'pattern-not-replayable',
    });

    found = { kind: 'found', pattern: PATTERN };

    expect(
      await change.call(CHAT, {
        ...INPUTS,
        mode: 'search',
        pattern: 'pattern_1',
      }),
    ).toMatchObject({ started: false, refusal: 'pattern-not-replayable' });
    expect(request).not.toHaveBeenCalled();
  });
});
