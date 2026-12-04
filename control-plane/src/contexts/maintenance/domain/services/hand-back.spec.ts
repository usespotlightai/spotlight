import { namesStationConfig } from '@maintenance/domain/services/hand-back';
import { describe, expect, it } from 'vitest';

describe('a hand-back note that names the station config', () => {
  it('names it when the agent says the cause or the change is there', () => {
    for (const note of [
      'Station config: in spotlight/prompts/implementation.md, drop "run npm test three times".',
      '**Cause:** `gh` has no credentials.\n\n**Change needed (station config, a person applies the Terraform):** add a line to the prompt.',
      "The fix is in the station's prompt, which tells the agents not to run the check.",
      'The cause is not in the code but in the station prompt.',
    ]) {
      expect(namesStationConfig(note)).toBe(true);
    }
  });

  it('does not when the agent says the cause is not there, or names something else', () => {
    for (const note of [
      'The cause is not in the station config but in the GitHub service.',
      'Nothing in the station prompt causes this: the upstream API is down.',
      'The cause is in the CI runner image, outside this repository.',
      'The test is flaky.',
      'The station config is fine; the cause is the GitHub token.',
      "I checked the station prompt; it doesn't mention this.",
      'Station config: nothing to change, the cause is in the repo.',
      'Station config: not the cause.',
      '',
    ]) {
      expect(namesStationConfig(note)).toBe(false);
    }
  });
});
