import { randomUUID } from 'node:crypto';

import {
  SEARCH_OUTCOMES,
  type SearchOutcomesPort,
} from '@replays/application/ports/search-outcomes.port';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { ReconcileConfigPullRequests } from '@replays/application/services/reconcile-config-pull-requests.service';
import { canary as canaryTable } from '@replays/infrastructure/persistence/drizzle/schemas/canary.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { eventually } from './support/eventually';
import {
  baseline,
  BUSY,
  openPatternSearchFlow,
  pickedForCanary,
  QUIET,
  requests,
} from './support/pattern-search';
import * as schema from './support/schema';
import {
  app,
  BUILD,
  db,
  DELIVERY,
  github,
  searchRow,
  team,
  WITHIN,
} from './support/search-flow';

openPatternSearchFlow();

describe('a station search asked to fix a pattern', () => {
  it('still proposes the change for a canary when its control loss is under the margin but too spread out for the tasks compared to bound (R10-26)', async () => {
    // The line writes a limit that allows the candidate's 3 regressions, more than the station's replay noise would, so only its control decides the pick.
    const [{ replayCheck: before } = { replayCheck: null }] = await db
      .select({ replayCheck: schema.line.replayCheck })
      .from(schema.line)
      .where(eq(schema.line.id, DELIVERY));

    await db
      .update(schema.line)
      .set({
        replayCheck: {
          maxRegressions: 3,
          ceiling: 10,
          currency: 'USD',
          minGain: 0.05,
        },
      })
      .where(eq(schema.line.id, DELIVERY));

    try {
      const name = `unused-${randomUUID()}`;
      // The candidate fails 3 of the seed's 16 tasks: two searched and one of the 5 held out, so the search's random id never decides the case. The control reads only the held-out tasks: a loss of 1/5, under the margin, that 5 tasks cannot bound under it.
      const failing = (
        seedOriginals: ReadonlySet<string>,
        heldOut: ReadonlySet<string>,
      ) => {
        const sorted = [...seedOriginals].sort();

        return new Set([
          ...sorted.filter((each) => !heldOut.has(each)).slice(0, 2),
          ...sorted.filter((each) => heldOut.has(each)).slice(0, 1),
        ]);
      };
      const started = await pickedForCanary(
        name,
        'suggest',
        'drop-release-notes',
        undefined,
        {
          seed: 5,
          candidate: (original, seedOriginals, heldOut) =>
            failing(seedOriginals, heldOut).has(original) ? 1 : 5,
        },
      );
      const control = firstOf(
        (await searchRow(started.id))?.pick?.proofs ?? [],
      )?.control;

      expect(control).toMatchObject({ verdict: 'underpowered', tasks: 5 });
      expect(control?.loss).toBeCloseTo(1 / 5, 6);
      expect(control?.loss).toBeLessThan(0.25);
      expect(control?.bound).toBeGreaterThan(0.25);
      // The pick opens its config pull request, as for any unproven change.
      expect(
        await eventually(async () => {
          await app.get(OpenConfigPullRequests).processDue();

          return (
            firstOf(
              await db
                .select({ state: schema.configPullRequest.state })
                .from(schema.configPullRequest)
                .where(
                  and(
                    eq(schema.configPullRequest.searchId, started.id),
                    eq(schema.configPullRequest.state, 'opened'),
                  ),
                ),
            ) ?? null
          );
        }, WITHIN),
      ).toEqual({ state: 'opened' });
    } finally {
      await db
        .update(schema.line)
        .set({ replayCheck: before })
        .where(eq(schema.line.id, DELIVERY));
    }
  }, 600_000);

  it('does not decline a candidate for one regression the station’s replay noise allows on a line that writes no limit (R11-F16)', async () => {
    const [{ replayCheck: before } = { replayCheck: null }] = await db
      .select({ replayCheck: schema.line.replayCheck })
      .from(schema.line)
      .where(eq(schema.line.id, DELIVERY));

    await db
      .update(schema.line)
      .set({ replayCheck: null })
      .where(eq(schema.line.id, DELIVERY));

    try {
      // The candidate fails 1 searched task of the seed's 16, which an A/A comparison can flag by chance.
      const failing = (
        seedOriginals: ReadonlySet<string>,
        heldOut: ReadonlySet<string>,
      ) =>
        new Set(
          [...seedOriginals]
            .sort()
            .filter((each) => !heldOut.has(each))
            .slice(0, 1),
        );
      const started = await pickedForCanary(
        `unused-${randomUUID()}`,
        'suggest',
        'drop-release-notes',
        undefined,
        {
          seed: 5,
          candidate: (original, seedOriginals, heldOut) =>
            failing(seedOriginals, heldOut).has(original) ? 1 : 5,
        },
      );
      const proof = firstOf((await searchRow(started.id))?.pick?.proofs ?? []);

      // The suite's earlier replays measured the station's noise, which allows the one regression.
      expect(proof?.regressionLimit).toMatchObject({ kind: 'noise' });
      expect(proof?.regressionLimit?.max).toBeGreaterThanOrEqual(1);
    } finally {
      await db
        .update(schema.line)
        .set({ replayCheck: before })
        .where(eq(schema.line.id, DELIVERY));
    }
  }, 600_000);

  it('recommends merging an unused skill’s removal when no canary can decide at the station’s volume, merges it as the line’s onPass says, and keeps helped at medium for the pattern once merged (DOP-16, DOP-17)', async () => {
    baseline.current = QUIET;

    try {
      const name = `unused-${randomUUID()}`;
      // The candidate removes the unused skill and nothing else.
      const started = await pickedForCanary(
        name,
        'merge',
        'drop-small-pull-requests',
        [
          {
            part: 'skill',
            name: 'small-pull-requests',
            kind: 'removed',
            was: null,
            now: null,
          },
        ],
      );

      const opened = await eventually(async () => {
        await app.get(OpenConfigPullRequests).processDue();

        return (
          firstOf(
            await db
              .select()
              .from(schema.configPullRequest)
              .where(
                and(
                  eq(schema.configPullRequest.searchId, started.id),
                  eq(schema.configPullRequest.state, 'opened'),
                ),
              ),
          ) ?? null
        );
      }, WITHIN);

      expect(opened.canaryRoute).toMatchObject({
        kind: 'unused-removal',
        onPass: 'merge',
      });

      const body =
        github.opened.find((each) => each.branch === opened.branch)?.body ?? '';

      expect(body).toContain(
        'Spotlight recommends merging it: it removes an unused skill, `small-pull-requests`',
      );
      expect(body).toContain('No canary runs: at this station');
      expect(body).toContain('Spotlight merges it once it opens');
      expect(body).toContain('- `skill` · small-pull-requests: removed');
      expect(body).not.toContain('not set → not set');
      expect(body).not.toContain('runs it as a canary');

      await eventually(
        async () =>
          github.merged.some(
            (each) =>
              each.number === opened.number && each.head === opened.lastCommit,
          ),
        WITHIN,
      );
      expect(
        await db
          .select()
          .from(canaryTable)
          .where(eq(canaryTable.searchId, started.id)),
      ).toEqual([]);

      await db
        .update(schema.configPullRequest)
        .set({ checkedAt: new Date(Date.now() - 7 * 60 * 60_000) })
        .where(eq(schema.configPullRequest.id, opened.id));
      await eventually(async () => {
        await app.get(ReconcileConfigPullRequests).processDue();

        return (
          firstOf(
            await db
              .select({ state: schema.configPullRequest.state })
              .from(schema.configPullRequest)
              .where(eq(schema.configPullRequest.id, opened.id)),
          )?.state === 'merged'
        );
      }, WITHIN);

      expect(
        await requests().progress({
          workspaceId: team.workspaceId.value,
          stationId: BUILD,
          name,
        }),
      ).toMatchObject({
        state: 'proposed',
        pullRequest: {
          state: 'merged',
          canary: {
            verdict: 'helped',
            confidence: 'medium',
            from: 'unused-removal',
          },
        },
      });
      expect(
        (
          await app
            .get<SearchOutcomesPort>(SEARCH_OUTCOMES)
            .ofSearch(started.id)
        )?.pullRequest,
      ).toMatchObject({ state: 'merged', canaryRoute: 'unused-removal' });
    } finally {
      baseline.current = BUSY;
    }
  }, 600_000);

  it('says no canary runs and leaves any other change to a person when none can decide at the station’s volume (DOP-16)', async () => {
    baseline.current = QUIET;

    try {
      const started = await pickedForCanary(
        `unused-${randomUUID()}`,
        'merge',
        'trim-the-prompt',
      );
      const opened = await eventually(async () => {
        await app.get(OpenConfigPullRequests).processDue();

        return (
          firstOf(
            await db
              .select()
              .from(schema.configPullRequest)
              .where(
                and(
                  eq(schema.configPullRequest.searchId, started.id),
                  eq(schema.configPullRequest.state, 'opened'),
                ),
              ),
          ) ?? null
        );
      }, WITHIN);
      const body =
        github.opened.find((each) => each.branch === opened.branch)?.body ?? '';

      expect(opened.canaryRoute).toMatchObject({
        kind: 'person',
        because: 'undecidable',
      });
      expect(body).toContain('Spotlight proposes it for a person to judge.');
      expect(body).toContain('No canary runs: at this station');
      expect(body).not.toContain('runs it as a canary');
      expect(body).not.toContain('Spotlight recommends merging');
      expect(
        await db
          .select()
          .from(canaryTable)
          .where(eq(canaryTable.searchId, started.id)),
      ).toEqual([]);
      expect(github.merged.some((each) => each.number === opened.number)).toBe(
        false,
      );
    } finally {
      baseline.current = BUSY;
    }
  }, 600_000);
});
