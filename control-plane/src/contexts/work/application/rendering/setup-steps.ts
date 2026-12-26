import type { SetupStepDto } from '@work/application/dto/onboarding.dto';
import {
  type SetupState,
  type SetupStepKey,
  stepsFor,
  TAKEN,
} from '@work/domain/services/setup-list';

interface Wording {
  readonly title: string;
  readonly description: string;
}

interface SetupRunners {
  // The deployment gives the workspace platform runners, so the team has nothing to connect.
  readonly platform: boolean;
  // The workspace turns the platform runners on itself, so the team chooses between them and its own hosts.
  readonly selfService: boolean;
}

// The default harness and the providers whose keys it reads, by name.
export interface SetupModelKey {
  readonly harness: string;
  readonly providers: readonly string[];
}

export interface SetupFacts {
  readonly runners: SetupRunners;
  readonly modelKey: SetupModelKey;
}

const WORDING: Record<Exclude<SetupStepKey, 'model-key'>, Wording> = {
  github: {
    title: 'Install the GitHub App',
    description:
      'Connect Spotlight to the repository your team will work with. This lets Spotlight interact with your code through GitHub.',
  },
  harness: {
    title: 'Connect a host',
    description:
      'On the Runners page, connect a computer that runs agents with a harness such as Claude Code. A line’s tasks run on it once the line has a repository, which the next step adds.',
  },
  configuration: {
    title: 'Set up configuration as code',
    description:
      'Your own agent drafts the Terraform from your team’s code and opens a pull request.',
  },
};

export const CONFIGURATION_STEP: string = WORDING.configuration.title;

const PLATFORM_RUNNERS: Wording = {
  title: 'Run agents on the platform runners',
  description:
    'This deployment gives your workspace runners, so your team can start without connecting anything. Runs on them use their default image. To run a repository in another image, or to run agents on your own computers or cloud, connect a host or a pool on the Runners page.',
};

const SELF_SERVICE_RUNNERS: Wording = {
  title: 'Choose where agents run',
  description: 'In the cloud, on your own hosts, or both.',
};

const modelKeyNeed = ({ harness, providers }: SetupModelKey): string =>
  `${harness}, the default, needs a key from ${providers.join(' or ')}.`;

const wordingOf = (
  key: SetupStepKey,
  { runners, modelKey }: SetupFacts,
): Wording => {
  if (key === 'model-key') {
    return { title: 'Add a model key', description: modelKeyNeed(modelKey) };
  }

  if (key !== 'harness') {
    return WORDING[key];
  }

  if (runners.selfService) {
    return SELF_SERVICE_RUNNERS;
  }

  return runners.platform ? PLATFORM_RUNNERS : WORDING[key];
};

// The list as the setup task keeps it, so it says nothing of how far the team is.
export const listed = (
  needs: Pick<SetupState, 'needsModelKey'>,
  facts: SetupFacts,
): string =>
  stepsFor(needs)
    .map((key, index) => {
      const { title, description } = wordingOf(key, facts);

      return `${index + 1}. ${title}. ${description}`;
    })
    .join('\n');

// The list as it stands now. The other provider is one that the workspace has a key of, but whose keys the default harness does not read.
export const shownFor = (
  state: SetupState,
  facts: SetupFacts,
  otherProvider: string | null,
): readonly SetupStepDto[] =>
  stepsFor(state).map((key) => {
    const step = {
      key,
      ...wordingOf(key, facts),
      done: TAKEN[key](state),
    };

    return key === 'model-key' && !step.done && otherProvider !== null
      ? {
          ...step,
          description: `Your ${otherProvider} key is saved, but ${step.description}`,
        }
      : step;
  });
