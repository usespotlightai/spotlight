import { RunConfigs } from '@maintenance/infrastructure/acl/run-configs.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { StationConfigShape } from '@work/application/contracts/station-config.contract';
import type { StationRunsPort } from '@work/application/ports/station-runs.port';
import { describe, expect, it } from 'vitest';

const CONFIG: StationConfigShape = {
  prompt: 'Implement the task.',
  harness: 'claude-code',
  model: 'opus',
  effort: null,
  profile: null,
  image: null,
  repositories: [{ name: 'acme/api', setup: 'npm ci' }],
  skills: [{ key: 'tidepool-conventions', hash: 'skill_1' }],
  tools: ['linear.comment'],
  decisions: true,
  memories: false,
  memoryFiles: [],
  judge: { rubricHash: 'rubric_1' },
};

const configsOf = (configs: readonly StationConfigShape[]) => {
  const asked: string[][] = [];
  const runs = partial<StationRunsPort>({
    configsInOrder: async (fingerprints: readonly string[]) => {
      asked.push([...fingerprints]);
      return configs.map((config, at) => ({
        fingerprint: `config_${at}`,
        config,
        changes: [],
      }));
    },
  });

  return { adapter: new RunConfigs(runs), asked };
};

describe('the station configs of runs, as maintenance reads them', () => {
  it('gives each config its prompt, its skills and the rest of its agent settings', async () => {
    const { adapter, asked } = configsOf([CONFIG]);

    const configs = await adapter.configsOf(['config_0', 'config_gone']);

    expect(asked).toEqual([['config_0', 'config_gone']]);
    expect([...configs.keys()]).toEqual(['config_0']);
    expect(configs.get('config_0')).toMatchObject({
      prompt: 'Implement the task.',
      skills: [{ key: 'tidepool-conventions', hash: 'skill_1' }],
    });
  });

  it('changes the settings with what the agent reads, and not with the prompt, the skills or the judge', async () => {
    const { adapter } = configsOf([
      CONFIG,
      {
        ...CONFIG,
        prompt: 'Another prompt.',
        skills: [{ key: 'grafana', hash: 'skill_2' }],
        judge: { rubricHash: 'rubric_2' },
      },
      { ...CONFIG, model: 'sonnet' },
      { ...CONFIG, tools: [] },
    ]);

    const configs = await adapter.configsOf([]);
    const settings = [...configs.values()].map((each) => each.settings);

    expect(settings[1]).toBe(settings[0]);
    expect(settings[2]).not.toBe(settings[0]);
    expect(settings[3]).not.toBe(settings[0]);
  });
});
