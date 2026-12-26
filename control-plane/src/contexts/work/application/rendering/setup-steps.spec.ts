import { listed, shownFor } from '@work/application/rendering/setup-steps';
import { SETUP_STEPS, type SetupState } from '@work/domain/services/setup-list';
import { describe, expect, it } from 'vitest';

const nothing: SetupState = {
  connectedToGitHub: false,
  hasHarness: false,
  needsModelKey: false,
  hasModelKey: false,
  configured: false,
};

const OWN = { platform: false, selfService: false };
const PLATFORM = { platform: true, selfService: false };
const NO_KEY = { needsModelKey: false };
const KEY = { needsModelKey: true };

describe('listed', () => {
  it('writes the list out in the order it is worked through', () => {
    const lines = listed(OWN, NO_KEY).split('\n');

    expect(lines).toHaveLength(SETUP_STEPS.length - 1);
    expect(lines[0]).toBe(
      '1. Install the GitHub App. Connect Spotlight to the repository your team will work with. This lets Spotlight interact with your code through GitHub.',
    );
    expect(lines[1]).toMatch(/^2\. Connect a host\./);
  });

  it('does not promise that runs start before a line has a repository', () => {
    const host = listed(OWN, NO_KEY).split('\n')[1];

    expect(host).not.toContain('as soon as the host reports in');
    expect(host).toContain('once the line has a repository');
  });

  it('tells a team with platform runners that it has nothing to connect, and how to use its own image', () => {
    const runners = listed(PLATFORM, NO_KEY).split('\n')[1];

    expect(runners).toMatch(/^2\. Run agents on the platform runners\./);
    expect(runners).toContain('without connecting anything');
    expect(runners).toContain('To run a repository in another image');
  });
});

describe('listed for a workspace that needs a model key', () => {
  it('asks for the key once the team chose where agents run', () => {
    expect(listed(PLATFORM, KEY).split('\n')[2]).toBe(
      '3. Add a model key. Claude Code, the default, needs an Anthropic key, and Codex an OpenAI key.',
    );
    expect(listed(OWN, NO_KEY)).not.toContain('model key');
  });
});

describe('listed for a workspace that turns the platform runners on itself', () => {
  it.each([true, false])(
    'offers both ways to run agents, with the runners on: %s',
    (platform) => {
      expect(
        listed({ platform, selfService: true }, NO_KEY).split('\n')[1],
      ).toBe(
        '2. Choose where agents run. In the cloud, on your own hosts, or both.',
      );
    },
  );
});

describe('shownFor', () => {
  it('shows the list in the order it is worked through', () => {
    expect(
      shownFor({ ...nothing, ...KEY }, OWN).map((each) => each.key),
    ).toEqual([...SETUP_STEPS]);
  });

  it('ticks off what the team has already done', () => {
    const shown = shownFor({ ...nothing, hasHarness: true }, OWN);

    expect(shown.find((each) => each.key === 'harness')?.done).toBe(true);
    expect(shown.filter((each) => each.done)).toHaveLength(1);
  });

  it('names the runners step for the platform runners, keeping its key', () => {
    const shown = shownFor(nothing, PLATFORM).find(
      (each) => each.key === 'harness',
    );

    expect(shown?.title).toBe('Run agents on the platform runners');
    expect(shownFor(nothing, OWN)[1]?.title).toBe('Connect a host');
  });
});
