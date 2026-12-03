import type {
  TeamRunSpend,
  TeamRunSpendPort,
} from '@insights/application/ports/team-run-spend.port';
import { ownedIn } from '@insights/scoped.fake-spec';

export const teamRunSpendInMemory = (): TeamRunSpendPort & {
  readonly spending: Map<string, TeamRunSpend>;
} => {
  const spending = new Map<string, TeamRunSpend>();

  return {
    spending,
    spent: async (run) => {
      const kept = spending.get(run.runId.value);

      if (!kept || kept.attempt <= run.attempt) {
        spending.set(run.runId.value, run);
      }
    },
    removeIn: async (scope) => {
      for (const [id, each] of spending) {
        if (ownedIn(scope, each)) {
          spending.delete(id);
        }
      }
    },
  };
};
