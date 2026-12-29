// Juno is an agent that somebody added in the app. Who may do what to it, also after Terraform took it over?
//
//   a member renames it    // → done
//   a member grants it tools    // → refused: for admins
//   Terraform adopts it, an admin renames it    // → refused: managed in Terraform
//   Terraform adopts it, a member pauses it    // → done
//   an outsider pauses it    // → refused: not of the team
import { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { AgentChangeNotAllowedError } from '@agents/domain/exceptions/agent-change-not-allowed.error';
import { AgentManagedInTerraformError } from '@agents/domain/exceptions/agent-managed-in-terraform.error';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { TaskPolicy } from '@agents/domain/value-objects/task-policy.vo';
import { ToolGrant } from '@agents/domain/value-objects/tool-grant.vo';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const PEOPLE = ['an outsider', 'a member', 'an admin'] as const;

type Person = (typeof PEOPLE)[number];

const ACTS = [
  'pauses it',
  'resumes it',
  'renames it',
  'grants it tools',
  'renames it and grants it tools',
  'deletes it',
] as const;

type Act = (typeof ACTS)[number];

type Step =
  | { readonly by: Person; readonly act: Act }
  | { readonly by: 'Terraform'; readonly act: 'adopts it' };

const STEPS: readonly Step[] = [
  { by: 'Terraform', act: 'adopts it' },
  ...PEOPLE.flatMap((by) => ACTS.map((act) => ({ by, act }))),
];

type Answer =
  | 'done'
  | 'refused: not of the team'
  | 'refused: managed in Terraform'
  | 'refused: for admins'
  | 'it is gone';

// ---- What must become of it ----

interface Expected {
  readonly gone: boolean;
  readonly paused: boolean;
  readonly inTerraform: boolean;
  readonly named: 'Juno' | 'Ada';
  readonly tools: number;
}

const BEGUN: Expected = {
  gone: false,
  paused: false,
  inTerraform: false,
  named: 'Juno',
  tools: 0,
};

const DOES: Readonly<Record<Act, Partial<Expected>>> = {
  'pauses it': { paused: true },
  'resumes it': { paused: false },
  'renames it': { named: 'Ada' },
  'grants it tools': { tools: 1 },
  'renames it and grants it tools': { named: 'Ada', tools: 1 },
  'deletes it': { gone: true },
};

const FOR_ANY_MEMBER: readonly Act[] = ['pauses it', 'resumes it'];

const FOR_ADMINS: readonly Act[] = [
  'grants it tools',
  'renames it and grants it tools',
  'deletes it',
];

const mustAnswer = (so: Expected, step: Step): Answer => {
  if (so.gone) {
    return 'it is gone';
  }

  if (step.by === 'Terraform') {
    return 'done';
  }

  if (step.by === 'an outsider') {
    return 'refused: not of the team';
  }

  if (so.inTerraform && !FOR_ANY_MEMBER.includes(step.act)) {
    return 'refused: managed in Terraform';
  }

  return step.by === 'a member' && FOR_ADMINS.includes(step.act)
    ? 'refused: for admins'
    : 'done';
};

const mustBecome = (so: Expected, step: Step): Expected => {
  if (mustAnswer(so, step) !== 'done') {
    return so;
  }

  return step.by === 'Terraform'
    ? { ...so, inTerraform: true, named: 'Juno', tools: 0 }
    : { ...so, ...DOES[step.act] };
};

// ---- What becomes of it ----

const WORKSPACE = WorkspaceId.of('ws_1');

const MADE = { at: new Date(0), by: ChangeActor.spotlight(WORKSPACE) };

const STANDINGS = {
  'an outsider': { actsOnTeam: false, isAdmin: false, isMember: false },
  'a member': { actsOnTeam: true, isAdmin: false, isMember: true },
  'an admin': { actsOnTeam: true, isAdmin: true, isMember: false },
} as const;

const juno = () =>
  Agent.add({
    ...MADE,
    id: AgentId.of('agent_1'),
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    name: AgentName.of('Juno'),
    role: AgentRole.of(''),
    look: null,
    harnesses: [],
    roster: AgentRoster.of([]),
    standing: STANDINGS['a member'],
  });

const ADA = AgentName.of('Ada');

const SENTRY = [ToolGrant.of('sentry')];

const taking = (agent: Agent, step: Step): Agent => {
  if (step.by === 'Terraform') {
    return agent.adopt(
      {
        key: AgentKey.of('juno'),
        name: AgentName.of('Juno'),
        role: AgentRole.of(''),
        look: null,
        prompt: AgentPrompt.none,
        harness: null,
        model: null,
        effort: null,
        repositories: null,
        tools: [],
        tasks: TaskPolicy.withDefaults({}),
        monthlyCeiling: MonthlyCeiling.byDefault,
        routines: [],
      },
      0,
      MADE,
    );
  }

  const standing = STANDINGS[step.by];

  switch (step.act) {
    case 'pauses it':
      return agent.pause(standing, MADE);
    case 'resumes it':
      return agent.resume(standing, MADE);
    case 'renames it':
      return agent.change({ name: ADA }, standing, MADE);
    case 'grants it tools':
      return agent.change({ tools: SENTRY }, standing, MADE);
    case 'renames it and grants it tools':
      return agent.change({ name: ADA, tools: SENTRY }, standing, MADE);
    case 'deletes it':
      return agent.delete(standing, MADE);
  }
};

const refusalOf = (error: unknown): Answer => {
  if (error instanceof AgentManagedInTerraformError) {
    return 'refused: managed in Terraform';
  }

  if (error instanceof AgentChangeNotAllowedError) {
    return error.message.includes('Only workspace admins')
      ? 'refused: for admins'
      : 'refused: not of the team';
  }

  throw error;
};

const stateOf = (agent: Agent): Expected => ({
  gone: agent.isDeleted,
  paused: agent.paused,
  inTerraform: agent.managedBy === 'terraform',
  named: agent.name.equals(ADA) ? 'Ada' : 'Juno',
  tools: agent.tools.length,
});

oracleProperty({
  id: 'agent-rights',
  law: {
    statement:
      'A member of its team pauses, resumes and describes an agent. Only an admin of the workspace changes what it may use, or deletes it. Once Terraform manages it, the app only pauses and resumes it. Nobody outside its team does anything to it, and a refused act changes nothing.',
    authority:
      "The table of AgentRights. AgentChangeNotAllowedError: 'Only members of its team can add, change or pause an agent.', 'Only workspace admins can change an agent’s tools, lines and ceiling, or delete it.' AgentManagedInTerraformError: 'is managed in Terraform. Please change it there.'",
    limits:
      'One agent and three acts. Renaming stands for everything that describes an agent, and tools for everything that limits it. Who may configure the workspace with a token is the rule of the resource API, not of the agent.',
  },
  owns: [
    'src/contexts/agents/domain/aggregates/agent.aggregate.ts#Agent.change',
    'src/contexts/agents/domain/aggregates/agent.aggregate.ts#Agent.adopt',
    'src/contexts/agents/domain/aggregates/agent.aggregate.ts#Agent.pause',
    'src/contexts/agents/domain/aggregates/agent.aggregate.ts#Agent.resume',
    'src/contexts/agents/domain/aggregates/agent.aggregate.ts#Agent.delete',
    'src/contexts/agents/domain/services/agent-rights.ts#AgentRights.assertPauses',
    'src/contexts/agents/domain/services/agent-rights.ts#AgentRights.assertDescribes',
    'src/contexts/agents/domain/services/agent-rights.ts#AgentRights.assertLimits',
  ],
  histories: sequences(STEPS, 3),
  label: (steps) =>
    steps.map(({ by, act }) => `${by} ${act}`).join(', ') || 'nothing happens',
  resolve: (steps: readonly Step[]) => steps,
  model: (steps) => {
    const answers: Answer[] = [];
    let so = BEGUN;

    for (const step of steps) {
      answers.push(mustAnswer(so, step));
      so = mustBecome(so, step);
    }

    return { answers, end: so };
  },
  driver: noting((steps, observe) => {
    const answers: Answer[] = [];
    let agent = juno();

    for (const step of steps) {
      if (agent.isDeleted) {
        answers.push('it is gone');
        continue;
      }

      try {
        agent = taking(agent, step);
        answers.push('done');
      } catch (error) {
        answers.push(refusalOf(error));
      }
    }

    observe('answers', answers);
    observe('end', stateOf(agent));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'each may do what their standing allows',
      seen(observations, 'answers'),
      expected.answers,
    ) ??
    differs(
      'end',
      'only what was allowed changes the agent',
      seen(observations, 'end'),
      expected.end,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nobody is told',
      law: 'each may do what their standing allows',
      history: { enumerated: 0 },
      corrupt: saying('answers', null),
    },
    {
      name: 'nothing became of it',
      law: 'only what was allowed changes the agent',
      history: { enumerated: 0 },
      corrupt: saying('end', null),
    },
  ],
});
