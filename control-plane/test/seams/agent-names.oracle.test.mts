// A workspace has two teams, and each may add agents. Which names can they take, and what does Terraform call them?
//
//   Core adds Juno, Core adds juno    // → refused: the workspace has a Juno
//   Core adds Juno, Web adds Juno    // → refused as well
//   Core adds Zoe, Core adds Zoë    // → zoe and zoe-2
//   Core adds Zoe, Web adds Zoë    // → zoe and zoe
//   Core adds ジュノ    // → agent
//   Core adds Everyone    // → refused: it means something in a tag
import { AddAgentCommand } from '@agents/application/commands/add-agent.command';
import { AddAgentHandler } from '@agents/application/commands/handlers/add-agent.handler';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { AgentNameTakenError } from '@agents/domain/exceptions/agent-name-taken.error';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// What people write, the tag it becomes, and the key it makes. Null where no agent can be called that.
const NAMES = {
  Juno: { tag: 'juno', key: 'juno' },
  ' juno ': { tag: 'juno', key: 'juno' },
  Zoe: { tag: 'zoe', key: 'zoe' },
  Zoë: { tag: 'zoë', key: 'zoe' },
  // The same letters, with the mark on its own.
  'Zoe\u0308': { tag: 'zoë', key: 'zoe' },
  ジュノ: { tag: 'ジュノ', key: 'agent' },
  Everyone: null,
  'Big Juno': null,
  '9lives': null,
} as const;

type Name = keyof typeof NAMES;

const TEAMS = ['Core', 'Web'] as const;

type Team = (typeof TEAMS)[number];

interface Step {
  readonly team: Team;
  readonly name: Name;
}

const STEPS: readonly Step[] = TEAMS.flatMap((team) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  (Object.keys(NAMES) as readonly Name[]).map((name) => ({ team, name })),
);

// ---- What must become of it ----

interface Named {
  readonly team: Team;
  readonly tag: string;
  readonly key: string;
}

const freeKey = (made: string, taken: readonly string[]): string =>
  [made, `${made}-2`, `${made}-3`].find((each) => !taken.includes(each)) ?? '';

const mustJoin = (
  agents: readonly Named[],
  { team, name }: Step,
): Named | 'taken' | 'invalid' => {
  const rule = NAMES[name];

  if (rule === null) {
    return 'invalid';
  }

  return agents.some((each) => each.tag === rule.tag)
    ? 'taken'
    : {
        team,
        tag: rule.tag,
        key: freeKey(
          rule.key,
          agents.flatMap((each) => (each.team === team ? [each.key] : [])),
        ),
      };
};

// ---- What becomes of it ----

const WORKSPACE = WorkspaceId.of('ws_1');

const ANN = Actor.of(PersonPrincipal.of(UserId.of('Ann')), Client.named('web'));

class Workspace {
  readonly #agents: Agent[] = [];

  readonly #adding = new AddAgentHandler(
    {
      standingOn: async (teamId) => ({
        teamId,
        workspaceId: WORKSPACE,
        actsOnTeam: true,
        isAdmin: false,
        isMember: true,
      }),
      standingsIn: async () => null,
    },
    { known: () => [], usableIn: async () => [] },
    partial<AgentRepository>({
      rosterOf: async (teamId) =>
        AgentRoster.of(
          this.#agents.filter((each) => each.teamId.equals(teamId)),
        ),
      // The database keeps one agent per tag in a workspace.
      save: async (agent) => {
        if (this.#agents.some((each) => each.name.equals(agent.name))) {
          throw new AgentNameTakenError(agent.name.value);
        }

        this.#agents.push(agent);
      },
    }),
    { generate: () => `agent_${this.#agents.length + 1}` },
    { inTransaction: (work) => work() },
    partial<ClockPort>({ now: () => new Date(0) }),
  );

  async add({ team, name }: Step): Promise<string> {
    try {
      await this.#adding.execute(
        new AddAgentCommand(team, ANN, name, '', null),
      );

      return firstOf(this.#agents.slice(-1))?.key.value ?? 'nobody';
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }

      return /already/.test(error.message) ? 'taken' : 'invalid';
    }
  }

  get all(): readonly Named[] {
    return this.#agents.map((each) => ({
      team: each.teamId.value === 'Core' ? 'Core' : 'Web',
      tag: each.name.tag,
      key: each.key.value,
    }));
  }
}

oracleProperty({
  id: 'agent-names',
  law: {
    statement:
      'The name of an agent is one word that starts with a letter of any script and means nothing else in a tag. No two agents of a workspace share it, whatever the case of its letters or the way an accent is written. Its key comes from the name, and gets a number when a teammate has it.',
    authority:
      "The descriptions of AgentName ('The case of the letters makes no difference'), of its tag ('The form that no two agents of a workspace share') and of AgentKey.from ('with a number when an agent of the team has it already').",
    limits:
      'Two teams of one workspace and three agents. That two agents join at the same moment is stopped by a lock and an index of the database, which are not here. The longest name and the most agents of a team are in plain tests.',
  },
  owns: [
    'src/contexts/agents/application/commands/handlers/add-agent.handler.ts#AddAgentHandler.execute',
    'src/contexts/agents/domain/value-objects/agent-name.vo.ts#AgentName.of',
    'src/contexts/agents/domain/value-objects/agent-name.vo.ts#AgentName.equals',
    'src/contexts/agents/domain/value-objects/agent-key.vo.ts#AgentKey.from',
    'src/contexts/agents/domain/value-objects/agent-roster.vo.ts#AgentRoster.freeKey',
  ],
  histories: sequences(STEPS, 3),
  label: (steps) =>
    steps.map(({ team, name }) => `${team} adds ${name}`).join(', ') ||
    'nobody adds one',
  resolve: (steps: readonly Step[]) => steps,
  model: (steps) => {
    const answers: string[] = [];
    let agents: readonly Named[] = [];

    for (const step of steps) {
      const joined = mustJoin(agents, step);

      if (typeof joined === 'string') {
        answers.push(joined);
      } else {
        answers.push(joined.key);
        agents = [...agents, joined];
      }
    }

    return { answers, agents };
  },
  driver: noting(async (steps, observe) => {
    const workspace = new Workspace();
    const answers: string[] = [];

    for (const step of steps) {
      answers.push(await workspace.add(step));
    }

    observe('answers', answers);
    observe('agents', workspace.all);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'each name is taken, refused or gets its key',
      seen(observations, 'answers'),
      expected.answers,
    ) ??
    differs(
      'agents',
      'the workspace has the agents that could join',
      seen(observations, 'agents'),
      expected.agents,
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
      law: 'each name is taken, refused or gets its key',
      history: { enumerated: 0 },
      corrupt: saying('answers', null),
    },
    {
      name: 'nobody joined',
      law: 'the workspace has the agents that could join',
      history: { enumerated: 0 },
      corrupt: saying('agents', null),
    },
  ],
});
