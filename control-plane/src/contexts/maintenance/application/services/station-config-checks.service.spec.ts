import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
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

          return {
            files: [
              {
                repository: 'acme/infra',
                path: pullRequest.endsWith('/1') ? 'main.tf' : 'lines.tf',
              },
            ],
            complete: true,
          };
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

    expect([...(files ?? [])].sort()).toEqual(['lines.tf', 'main.tf']);
    expect(most).toBe(1);
  });

  it('asks again while GitHub does not send the files, then says that it does not know them, which is not none', async () => {
    const checks = new StationConfigChecks(
      partial<LinesPort>({
        line: async () =>
          partial<MaintainedLine>({
            source: { repository: 'acme/infra', path: 'main.tf' },
          }),
      }),
      {
        changedIn: async () => {
          throw new Error('GitHub does not answer');
        },
      },
      partial({}),
      partial({}),
      partial({}),
      partial<LoggerPort>({ warn: () => {} }),
    );
    const filesOf = (givingUp: boolean) =>
      checks.configFilesOf(
        aFiledPattern('pattern_1', NOW),
        ['https://github.com/acme/infra/pull/1'],
        givingUp,
      );

    await expect(filesOf(false)).rejects.toThrow('GitHub does not answer');
    expect(await filesOf(true)).toBeNull();
  });

  it('does not take a list that GitHub cut short for one without files of the config', async () => {
    const filesOf = (path: string, ...complete: readonly boolean[]) =>
      new StationConfigChecks(
        partial<LinesPort>({
          line: async () =>
            partial<MaintainedLine>({
              source: { repository: 'acme/infra', path: 'main.tf' },
            }),
        }),
        {
          changedIn: async (_workspaceId, pullRequest) => ({
            files: [{ repository: 'acme/infra', path }],
            complete: complete[Number(pullRequest.split('/').pop()) - 1],
          }),
        },
        partial({}),
        partial({}),
        partial({}),
        partial({}),
      ).configFilesOf(
        aFiledPattern('pattern_1', NOW),
        complete.map((_, at) => `https://github.com/acme/infra/pull/${at + 1}`),
        false,
      );

    expect(await filesOf('src/app.ts', true)).toEqual([]);
    expect(await filesOf('src/app.ts', false)).toBeNull();
    expect(await filesOf('src/app.ts', false, true)).toBeNull();
    expect(await filesOf('src/app.ts', true, false)).toBeNull();
    expect(await filesOf('main.tf', false)).toEqual(['main.tf']);
  });
});
