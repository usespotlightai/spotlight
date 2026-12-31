// Which agent a line names after a person chooses one in the app.
//
//   an admin chooses juno for a line that names nobody        // → the line names juno, and says that it changed
//   an admin chooses the agent that the line names already    // → nothing changes, and nothing is told
//   an admin chooses juno for a line that Terraform manages   // → refused
//   a member chooses juno                                     // → refused
//   an admin of the team names the line of another team       // → no such line
import { teamAccess } from '@identity/application/ports/workspace-access.fake-spec';
import { ChooseDefaultAgentCommand } from '@lines/application/commands/choose-default-agent.command';
import { ChooseDefaultAgentHandler } from '@lines/application/commands/handlers/choose-default-agent.handler';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { ConfigSource } from '@lines/domain/value-objects/config-source.vo';
import { DefaultAgent } from '@lines/domain/value-objects/default-agent.vo';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import {
  actorFor,
  changeActorIn,
} from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { LinesInMemory } from './lines-in-memory';

const AGENTS = [null, 'juno', 'milo'] as const;

const CHOICES = [...AGENTS, 'Not a key'] as const;

interface History {
  readonly admin: boolean;
  readonly inTerraform: boolean;
  readonly ofTheTeam: boolean;
  readonly names: (typeof AGENTS)[number];
  readonly chooses: (typeof CHOICES)[number];
}

const HISTORIES: readonly History[] = [true, false].flatMap((admin) =>
  [false, true].flatMap((inTerraform) =>
    [true, false].flatMap((ofTheTeam) =>
      AGENTS.flatMap((names) =>
        CHOICES.map((chooses): History => ({
          admin,
          inTerraform,
          ofTheTeam,
          names,
          chooses,
        })),
      ),
    ),
  ),
);

interface Owed {
  readonly outcome: string;
  readonly names: string | null;
  readonly told: number;
}

const owedOf = (history: History): Owed => {
  const { admin, inTerraform, ofTheTeam, names, chooses } = history;
  const same = { names, told: 0 };

  if (!ofTheTeam) {
    return { ...same, outcome: 'not-found' };
  }

  if (!admin) {
    return { ...same, outcome: 'forbidden' };
  }

  if (chooses === 'Not a key') {
    return { ...same, outcome: 'invalid' };
  }

  return inTerraform
    ? { ...same, outcome: 'not-allowed' }
    : { outcome: 'chosen', names: chooses, told: chooses === names ? 0 : 1 };
};

const TEAM = TeamId.of('team_1');

const agentOf = (key: string | null) =>
  key === null ? null : DefaultAgent.of(key);

const lineThat = ({ inTerraform, names }: History): Line => {
  let next = 0;
  const line = Line.create({
    by: changeActorIn(),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TEAM,
    line: BUILT_IN_LINES[0],
    harness: HarnessId.of('dev'),
    newId: () => `id_${++next}`,
  });

  return Line.rehydrate({
    id: line.id,
    workspaceId: line.workspaceId,
    teamId: line.teamId,
    key: line.key,
    name: line.name,
    stations: line.stations,
    reactions: line.reactions,
    defaultAgent: agentOf(names),
    source: inTerraform
      ? ConfigSource.of({ repository: 'acme/config', path: 'delivery.tf' })
      : null,
    version: 3,
  });
};

const CHOSEN = 'whom the line names, and what the person hears';

oracleProperty({
  id: 'lines-default-agent',
  law: {
    statement:
      'A workspace admin chooses the default agent of a line, or none, and the line says once that it changed. A line that Terraform manages, and one that a member asks to change, stays as it is. A line of another team is not found. Choosing the agent that the line names already changes nothing.',
    authority:
      "The owner's plan for one voice in a line: people can name a default agent for a line. What Terraform manages changes there only, as for agents.",
    limits:
      'One line, and one choice. That the team has the agent is not checked: a line may name one before it exists.',
  },
  owns: [
    'src/contexts/lines/application/commands/handlers/choose-default-agent.handler.ts#ChooseDefaultAgentHandler.execute',
    'src/contexts/lines/domain/aggregates/line.aggregate.ts#Line.lookedAfterBy',
  ],
  histories: HISTORIES,
  label: ({ admin, inTerraform, ofTheTeam, names, chooses }) =>
    `${admin ? 'an admin' : 'a member'} chooses ${chooses ?? 'nobody'} for a line${ofTheTeam ? '' : ' of another team'}${inTerraform ? ' in Terraform' : ''} that names ${names ?? 'nobody'}`,
  model: owedOf,
  driver: noting(async (history, observe) => {
    const lines = new LinesInMemory();
    const line = lineThat(history);
    const team = history.ofTheTeam ? TEAM : TeamId.of('team_2');

    await lines.add(line);

    const outcome = await new ChooseDefaultAgentHandler(
      teamAccess(team, history.admin),
      lines,
    )
      .execute(
        new ChooseDefaultAgentCommand(
          team.value,
          line.id.value,
          actorFor(),
          history.chooses,
        ),
      )
      .catch((error: unknown) => {
        if (error instanceof TranslatedDomainError) {
          return error.kind;
        }

        throw error;
      });

    observe('owed', {
      outcome,
      names: (await lines.find(line.id))?.defaultAgent?.key ?? null,
      told: lines.told.length,
    });
  }),
  check: (_history, observations, owed): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('owed', CHOSEN, seen(observations, 'owed'), owed) ??
    pass,
  calibrations: [
    {
      name: 'the line keeps its agent',
      law: CHOSEN,
      history: { enumerated: 1 },
      corrupt: saying('owed', { outcome: 'chosen', names: null, told: 0 }),
    },
  ],
});
