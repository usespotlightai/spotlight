import { namesStationConfig } from '@maintenance/domain/services/hand-back';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

describe('a hand-back note that names the station config', () => {
  it('names it when the agent says the cause or the change is there', () => {
    for (const note of [
      'Station config: in spotlight/prompts/implementation.md, drop "run npm test three times".',
      '**Cause:** `gh` has no credentials.\n\n**Change needed (station config, a person applies the Terraform):** add a line to the prompt.',
      "The fix is in the station's prompt, which tells the agents not to run the check.",
      'The cause is not in the code but in the station prompt.',
      'No code change. Cause is the Implementation station prompt: line 20 tells the agent to run `npm test` three times.',
      'The agent runs the formatter (the Implementation station prompt asks for it) after every edit.',
      "The fix belongs in the Code Review station's skills.",
      'The loop is caused by the Delivery station config.',
      'There is no bug in the code; the cause is in the station prompt.',
      'I found no issue in the tests and the cause is in the station prompt.',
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
      'The Implementation station prompt is fine; the cause is in the code.',
      'Not caused by the Implementation station prompt: the test itself is flaky.',
      'The cause is the Implementation station runner, not anything in this repository.',
      'Cause is the GitHub token, which the Delivery station uses.',
      'The test is run by the Implementation station prompt, but the failure is a real bug in the repo.',
      'Nothing to change in the station prompt.',
      'No change needed in the Implementation station prompt.',
      'Unrelated to the Implementation station prompt: the API is down.',
      '',
    ]) {
      expect(namesStationConfig(note)).toBe(false);
    }
  });

  it('leaves out no more than the name of the station before the config', () => {
    expect(
      namesStationConfig('Caused by The New Big Code Review station prompt.'),
    ).toBe(false);
    expect(namesStationConfig('Caused by Code Review station prompt.')).toBe(
      true,
    );
    expect(namesStationConfig('In Station Prompt')).toBe(false);
  });

  it('reads a note that names the station config many times quickly', () => {
    const named = 'not in the Code Review station prompt '.repeat(8_000);

    expect(
      cpuMsOf(() => {
        expect(namesStationConfig(named)).toBe(false);
        expect(namesStationConfig(`${named}but in the station prompt`)).toBe(
          true,
        );
        expect(
          namesStationConfig(`${'A-'.repeat(60_000)}! station prompt`),
        ).toBe(false);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
