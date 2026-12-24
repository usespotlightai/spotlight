// Which lines a new team has, whatever its people did before Lines hears that it was made.
//
//   a person makes a delivery line named Shipping, then Lines hears of the team   // → Shipping and Review
//   the team is deleted, then Lines hears of the team                             // → no line
import type { TeamProfile } from '@identity/application/ports/team-directory.port';
import { DeleteTeamLines } from '@lines/application/events/handlers/delete-team-lines.handler';
import { SeedLines } from '@lines/application/events/handlers/seed-lines.handler';
import { ApplyLines } from '@lines/application/services/apply-lines.service';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import { LinesInMemory } from './lines-in-memory';
import { QUIET } from './live-stream-in-memory';

const TEAM: TeamProfile = {
  id: TeamId.of('team_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  key: 'core',
  name: 'Core',
  members: [],
};

// The lines that a person makes, by key and role.
const MADE = {
  'a person makes Shipping, a delivery line': ['shipping', 'delivery'],
  'a person makes Checks, a review line': ['checks', 'review'],
  'a person makes a line of no role, under the key review': ['review', null],
} as const;

type Making = keyof typeof MADE;

const isMaking = (step: string): step is Making => step in MADE;

const STEPS = [
  'a person makes Shipping, a delivery line',
  'a person makes Checks, a review line',
  'a person makes a line of no role, under the key review',
  'the team is deleted',
  'Lines hears that it was made',
  'Lines hears that it was made, while a person makes Shipping',
  'Lines hears that it was made, and dies after the first line',
  'Lines hears that it was deleted',
] as const;

type Step = (typeof STEPS)[number];

const BUILT_IN = [
  ['delivery', 'delivery'],
  ['review', 'review'],
] as const;

type Laid = readonly [key: string, role: string | null];

// The rule: no two lines of a team have the same key or role, whoever comes first keeps it, and a deleted team has none.
const model = (steps: readonly Step[]): readonly string[] => {
  let lines: readonly Laid[] = [];
  let isDeleted = false;

  const make = (line: Laid): boolean => {
    const isFree =
      !isDeleted &&
      lines.every(
        ([key, role]) => key !== line[0] && (role === null || role !== line[1]),
      );

    if (isFree) {
      lines = [...lines, line];
    }

    return isFree;
  };

  for (const step of [...steps, 'Lines hears that it was made' as const]) {
    if (isMaking(step)) {
      make(MADE[step]);
    } else if (step === 'the team is deleted') {
      isDeleted ||= lines.length === 0;
    } else if (step !== 'Lines hears that it was deleted') {
      if (
        step === 'Lines hears that it was made, while a person makes Shipping'
      ) {
        make(MADE['a person makes Shipping, a delivery line']);
      }

      for (const line of BUILT_IN) {
        if (
          make(line) &&
          step === 'Lines hears that it was made, and dies after the first line'
        ) {
          break;
        }
      }
    }
  }

  return lines.map(([key, role]) => `${key} as ${role}`);
};

const driver = async (
  steps: readonly Step[],
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const lines = new LinesInMemory();
  let ids = 0;
  let team: TeamProfile | null = TEAM;
  const newId = { generate: () => `id_${(ids += 1)}` };

  // As a person's request does it, which finds no team once that is deleted, and is refused where the key or role is taken.
  const make = async (making: Making): Promise<void> => {
    const [key, role] = MADE[making];
    const opening = BUILT_IN_LINES.find(
      (each) => each.role?.value === (role ?? 'delivery'),
    );

    if (!team || !opening) {
      return;
    }

    await lines
      .add(
        Line.create({
          by: changeActorIn(),
          workspaceId: TEAM.workspaceId,
          teamId: TEAM.id,
          line: {
            ...opening,
            key: LineKey.of(key),
            role: role === null ? null : opening.role,
          },
          harness: HarnessId.of('claude-code'),
          newId: newId.generate,
        }),
      )
      .catch(() => undefined);
  };
  const teams = {
    find: async () => team,
    inWorkspace: async () => (team ? [team] : []),
  };
  const made = async (
    over: { meanwhile?: Making; dies?: boolean } = {},
  ): Promise<void> => {
    let added = 0;
    const seeding = new SeedLines(
      {
        add: async (line) => {
          if (over.dies && added > 0) {
            throw new Error('the server is gone');
          }
          if (over.meanwhile && added === 0) {
            await make(over.meanwhile);
          }

          await lines.add(line);
          added += 1;
        },
        save: (line) => lines.save(line),
        find: (id) => lines.find(id),
        ofTeam: (id) => lines.ofTeam(id),
        withDefaultAssignee: () => lines.withDefaultAssignee(),
      },
      teams,
      newId,
      HarnessId.of('claude-code'),
    );
    const heard = seeding.seed({
      workspaceId: TEAM.workspaceId,
      teamId: TEAM.id,
      origin: 'sign-up',
    });

    // It is told again when it failed.
    await (over.dies ? heard.catch(() => undefined) : heard);
  };
  const deleting = new DeleteTeamLines(
    lines,
    new ApplyLines(lines, lines, newId),
    lines,
    QUIET,
  );

  for (const step of [...steps, 'Lines hears that it was made' as const]) {
    if (isMaking(step)) {
      await make(step);
      continue;
    }

    switch (step) {
      case 'the team is deleted':
        // Identity refuses to delete a team that has a line.
        team = lines.all.length === 0 ? null : team;
        break;
      case 'Lines hears that it was made':
        await made();
        break;
      case 'Lines hears that it was made, while a person makes Shipping':
        await made({
          meanwhile: 'a person makes Shipping, a delivery line',
        });
        break;
      case 'Lines hears that it was made, and dies after the first line':
        await made({ dies: true });
        break;
      case 'Lines hears that it was deleted':
        if (team === null) {
          await deleting.deleteForTeam(TEAM.id);
        }
        break;
    }
  }

  observe(
    'lines',
    lines.all.map(({ key, role }) => `${key.value} as ${role?.value ?? null}`),
  );
};

oracleProperty({
  id: 'lines-of-new-teams',
  law: {
    statement:
      'In the end a team made at sign-up has the lines its people made, and each built-in line whose key and role none of those has. That holds whether the people were first, or came in between, and however often Lines hears that the team was made. A team that was deleted before Lines heard of it gets no line.',
    authority:
      "seed-lines.handler.spec.ts: 'opens every line a team starts with, for that team', 'opens no line twice when told again', 'leaves out a line whose role another line of the team has, and opens the others' and 'opens no line for a team that was deleted before it heard of it'. line-resource.e2e-spec.ts: 'limits a role to one line per team even past the check before writing'. delete-team-lines.handler.spec.ts: 'deletes every line a deleted team still has'.",
    limits:
      'Up to four steps, with the lines in memory. Lines hears of the team once more at the end. A team is not deleted between the check that it is there and the first line. Nobody deletes a line here: a built-in line that a person deleted comes back when Lines hears again that the team was made, as after a server that died before it noted that it was done.',
  },
  owns: [
    'src/contexts/lines/application/events/handlers/seed-lines.handler.ts#SeedLines.seed',
  ],
  histories: sequences(STEPS, 4),
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps,
  model,
  driver: noting(driver),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'lines',
      'the team has its own lines and the built-in ones they leave room for',
      seen(observations, 'lines'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'the team has no review line',
      law: 'the team has its own lines and the built-in ones they leave room for',
      history: { enumerated: 0 },
      corrupt: saying('lines', ['delivery as delivery']),
    },
  ],
});
