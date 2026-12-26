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

export interface SetupRunners {
  // The deployment gives the workspace platform runners, so the team has nothing to connect.
  readonly platform: boolean;
  // The workspace turns the platform runners on itself, so the team chooses between them and its own hosts.
  readonly selfService: boolean;
}

const WORDING: Record<SetupStepKey, Wording> = {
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
  'model-key': {
    title: 'Add a model key',
    description:
      'Claude Code, the default, needs an Anthropic key, and Codex an OpenAI key.',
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

const wordingOf = (key: SetupStepKey, runners: SetupRunners): Wording => {
  if (key !== 'harness') {
    return WORDING[key];
  }

  if (runners.selfService) {
    return SELF_SERVICE_RUNNERS;
  }

  return runners.platform ? PLATFORM_RUNNERS : WORDING[key];
};

export const listed = (
  runners: SetupRunners,
  needs: Pick<SetupState, 'needsModelKey'>,
): string =>
  stepsFor(needs)
    .map((key, index) => {
      const { title, description } = wordingOf(key, runners);

      return `${index + 1}. ${title}. ${description}`;
    })
    .join('\n');

export const shownFor = (
  state: SetupState,
  runners: SetupRunners,
): readonly SetupStepDto[] =>
  stepsFor(state).map((key) => ({
    key,
    ...wordingOf(key, runners),
    done: TAKEN[key](state),
  }));
