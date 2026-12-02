import type { RunConfigsPort } from '@maintenance/application/ports/run-configs.port';
import type { RunConfig } from '@maintenance/domain/value-objects/run-config';
import type { StationConfigShape } from '@work/application/contracts/station-config.contract';
import type { StationRunsPort } from '@work/application/ports/station-runs.port';

// Work keeps each config with its parts in order, so the same settings give the same text.
const runConfigOf = (config: StationConfigShape): RunConfig => ({
  prompt: config.prompt,
  skills: config.skills.map((each) => ({ key: each.key, hash: each.hash })),
  settings: JSON.stringify({
    harness: config.harness,
    model: config.model,
    effort: config.effort,
    profile: config.profile,
    image: config.image,
    repositories: config.repositories,
    tools: config.tools,
    decisions: config.decisions,
    memories: config.memories,
  }),
});

export class RunConfigs implements RunConfigsPort {
  constructor(private readonly runs: StationRunsPort) {}

  async configsOf(
    fingerprints: readonly string[],
  ): Promise<ReadonlyMap<string, RunConfig>> {
    const configs = await this.runs.configsInOrder(fingerprints);

    return new Map(
      configs.map((each) => [each.fingerprint, runConfigOf(each.config)]),
    );
  }
}
