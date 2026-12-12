// oxlint-disable no-console -- a command-line tool reports on the terminal
import { parseArgs } from 'node:util';

import type { RebuiltRunFacts } from '@insights/application/services/rebuild-run-facts.service';
import { openRunFactsRebuild } from '@insights/insights.run-facts-rebuild';
import { RunEndings } from '@maintenance/infrastructure/acl/run-endings.adapter';
import { SendBackCauses } from '@maintenance/infrastructure/acl/send-back-causes.adapter';
import { DrizzleCorrectionRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/correction.repository';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const READS_ONLY: DomainEventDispatcher = {
  dispatch: async () => {
    throw new Error('The run facts rebuild only reads corrections');
  },
};

const USAGE =
  'Usage: rebuild-run-facts [--workspace <id> [--team <id>]]\nWithout --workspace, rebuilds every workspace.';

const reported = ({ owner, rebuilt }: RebuiltRunFacts): void => {
  console.log(`Rebuilt ${rebuilt} run facts for ${owner}.`);
};

const given = (value: string | undefined): value is string => nonEmpty(value);

async function rebuild(): Promise<void> {
  const { values } = parseArgs({
    options: {
      workspace: { type: 'string' },
      team: { type: 'string' },
      help: { type: 'boolean' },
    },
  });

  const { workspace, team } = values;
  const asksForHelp = values.help === true;

  if (asksForHelp || (given(team) && !given(workspace))) {
    console.log(USAGE);
    process.exitCode = asksForHelp ? 0 : 1;
    return;
  }

  const { facts, close } = openRunFactsRebuild(
    new RunEndings(),
    (context) =>
      new SendBackCauses(new DrizzleCorrectionRepository(context, READS_ONLY)),
  );

  try {
    if (given(workspace) && given(team)) {
      reported(await facts.ofTeam(workspace, team));
      return;
    }

    await facts.ofWorkspaces(given(workspace) ? [workspace] : null, reported);
  } finally {
    await close();
  }
}

rebuild().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
