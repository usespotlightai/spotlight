import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-09T12:00:00.000Z');

describe('StationConfigChecks', () => {
  it('reads the files of each merged pull request one at a time, as one transaction’s client needs', async () => {
    let reading = 0;
    let most = 0;
    const checks = new StationConfigChecks(
      partial<LinesPort>({
        line: async () =>
          partial<MaintainedLine>({
            source: { repository: 'acme/infra', path: 'main.tf' },
          }),
      }),
      {
        changedIn: async (_workspaceId, pullRequest) => {
          reading += 1;
          most = Math.max(most, reading);
          await new Promise((resolve) => setTimeout(resolve, 0));
          reading -= 1;

          return [
            {
              repository: 'acme/infra',
              path: pullRequest.endsWith('/1') ? 'main.tf' : 'lines.tf',
            },
          ];
        },
      },
      partial({}),
      partial({}),
      partial({}),
      partial({}),
    );

    const files = await checks.configFilesOf(
      aFiledPattern('pattern_1', NOW),
      [
        'https://github.com/acme/infra/pull/1',
        'https://github.com/acme/infra/pull/2',
      ],
      false,
    );

    expect([...files].sort()).toEqual(['lines.tf', 'main.tf']);
    expect(most).toBe(1);
  });
});
