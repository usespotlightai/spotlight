import {
  listed,
  type SetupFacts,
  shownFor,
} from '@work/application/rendering/setup-steps';
import { OWN_HOSTS } from '@work/application/rendering/setup-steps.fake-spec';
import { SETUP_STEPS, type SetupState } from '@work/domain/services/setup-list';
import { describe, expect, it } from 'vitest';

const nothing: SetupState = {
  connectedToGitHub: false,
  hasHarness: false,
  needsModelKey: false,
  hasModelKey: false,
  configured: false,
};

const OWN = OWN_HOSTS;
const PLATFORM: SetupFacts = {
  ...OWN,
  runners: { platform: true, selfService: false },
};
const NO_KEY = { needsModelKey: false };
const KEY = { needsModelKey: true };

describe('listed', () => {
  it('writes the list out in the order it is worked through', () => {
    const lines = listed(NO_KEY, OWN).split('\n');

    expect(lines).toHaveLength(SETUP_STEPS.length - 1);
    expect(lines[0]).toBe(
      '1. Install the GitHub App. Connect Spotlight to the repository your team will work with. This lets Spotlight interact with your code through GitHub.',
    );
    expect(lines[1]).toMatch(/^2\. Connect a host\./);
  });

  it('does not promise that runs start before a line has a repository', () => {
    const host = listed(NO_KEY, OWN).split('\n')[1];

    expect(host).not.toContain('as soon as the host reports in');
    expect(host).toContain('once the line has a repository');
  });

  it('tells a team with platform runners that it has nothing to connect, and how to use its own image', () => {
    const runners = listed(NO_KEY, PLATFORM).split('\n')[1];

    expect(runners).toMatch(/^2\. Run agents on the platform runners\./);
    expect(runners).toContain('without connecting anything');
    expect(runners).toContain('To run a repository in another image');
  });
});

describe('listed for a workspace that needs a model key', () => {
  it('asks for the key once the team chose where agents run', () => {
    expect(listed(KEY, PLATFORM).split('\n')[2]).toBe(
      '3. Add a model key. Claude Code, the default, needs a key from Anthropic.',
    );
    expect(listed(NO_KEY, OWN)).not.toContain('model key');
  });
});

describe('listed for a workspace that turns the platform runners on itself', () => {
  it.each([true, false])(
    'offers both ways to run agents, with the runners on: %s',
    (platform) => {
      expect(
        listed(NO_KEY, {
          ...OWN,
          runners: { platform, selfService: true },
        }).split('\n')[1],
      ).toBe(
        '2. Choose where agents run. In the cloud, on your own hosts, or both.',
      );
    },
  );
});

describe('shownFor', () => {
  it('shows the list in the order it is worked through', () => {
    expect(
      shownFor({ ...nothing, ...KEY }, OWN, null).map((each) => each.key),
    ).toEqual([...SETUP_STEPS]);
  });

  it('ticks off what the team has already done', () => {
    const shown = shownFor({ ...nothing, hasHarness: true }, OWN, null);

    expect(shown.find((each) => each.key === 'harness')?.done).toBe(true);
    expect(shown.filter((each) => each.done)).toHaveLength(1);
  });

  it('names the runners step for the platform runners, keeping its key', () => {
    const shown = shownFor(nothing, PLATFORM, null).find(
      (each) => each.key === 'harness',
    );

    expect(shown?.title).toBe('Run agents on the platform runners');
    expect(shownFor(nothing, OWN, null)[1]?.title).toBe('Connect a host');
  });
});

describe('the model key step', () => {
  const step = (
    otherProvider: string | null,
    { hasModelKey = false, modelKey = OWN.modelKey } = {},
  ) =>
    shownFor(
      { ...nothing, needsModelKey: true, hasModelKey },
      { ...OWN, modelKey },
      otherProvider,
    ).find((each) => each.key === 'model-key');

  it('says which key is missing when the saved key does not fit the default harness', () => {
    expect(step('OpenAI')).toMatchObject({
      done: false,
      description:
        'Your OpenAI key is saved, but Claude Code, the default, needs a key from Anthropic.',
    });
    expect(
      step('Anthropic', {
        modelKey: { harness: 'Codex', providers: ['OpenAI'] },
      })?.description,
    ).toBe(
      'Your Anthropic key is saved, but Codex, the default, needs a key from OpenAI.',
    );
  });

  it('misses nothing once a key fits, whatever else is saved', () => {
    expect(step('OpenAI', { hasModelKey: true })).toMatchObject({
      done: true,
      description: 'Claude Code, the default, needs a key from Anthropic.',
    });
  });

  it('names every provider whose key the default harness reads', () => {
    expect(
      step(null, {
        modelKey: { harness: 'OpenCode', providers: ['Anthropic', 'OpenAI'] },
      })?.description,
    ).toBe('OpenCode, the default, needs a key from Anthropic or OpenAI.');
  });
});
