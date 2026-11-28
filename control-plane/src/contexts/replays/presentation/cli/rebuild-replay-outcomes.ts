// oxlint-disable no-console -- a command-line tool reports on the terminal
import { parseArgs } from 'node:util';

import { openReplayOutcomesRebuild } from '@replays/replays.replay-outcomes-rebuild';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const USAGE =
  'Usage: rebuild-replay-outcomes [--team <id>]\nWithout --team, rebuilds every team. A replay that cannot be rebuilt is named, the others are rebuilt, and the command exits with 1.';

async function rebuild(): Promise<void> {
  const { values } = parseArgs({
    options: {
      team: { type: 'string' },
      help: { type: 'boolean' },
    },
  });

  if (values.help) {
    console.log(USAGE);
    return;
  }

  const { outcomes, close } = openReplayOutcomesRebuild();
  let failures = 0;

  try {
    for (const teamId of nonEmpty(values.team)
      ? [values.team]
      : await outcomes.teams()) {
      const { rebuilt, failed } = await outcomes.ofTeam(teamId);

      console.log(`Rebuilt ${rebuilt} replay outcomes for team ${teamId}.`);

      for (const { replayId, error } of failed) {
        console.error(`Could not rebuild the outcome of replay ${replayId}.`);
        console.error(error);
      }

      failures += failed.length;
    }
  } finally {
    await close();
  }

  if (failures > 0) {
    console.error(`${failures} replay outcomes were not rebuilt.`);
    process.exitCode = 1;
  }
}

rebuild().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
