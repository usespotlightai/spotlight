import { DismissPatternCommand } from '@maintenance/application/commands/dismiss-pattern.command';
import { DismissPatternHandler } from '@maintenance/application/commands/handlers/dismiss-pattern.handler';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFiledPattern,
  aFixingPattern,
  aSurfacedPattern,
  memberOf,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-04T12:00:00.000Z');

const dismissing = (pattern: Pattern, note: WorkPort['note']) => {
  const saved: Pattern[] = [];
  const seen: unknown[] = [];
  const handler = new DismissPatternHandler(
    partial<TeamPatterns>({
      toChange: async ({ teamId, patternId, viewerId }, action) => {
        seen.push([teamId, patternId, viewerId, action]);

        return {
          viewer: partial<Awaited<ReturnType<TeamPatterns['seen']>>['viewer']>({
            by: UserId.of('user_1'),
          }),
          pattern,
        };
      },
    }),
    partial<PatternRepository>({
      save: async (each) => {
        saved.push(each);
      },
    }),
    partial<WorkPort>({ note }),
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
  );

  return { handler, saved, seen };
};

type Written = Pattern | null;

// What is stored, as the database keeps it: one saved in between refuses who read it before. Each of the writers in between saves right before the person does, once.
const racing = (
  stored: Pattern,
  between: readonly ((latest: Pattern) => Written)[],
) => {
  const writers = [...between];
  const saved: Pattern[] = [];
  const noted: string[] = [];
  let latest: Written = stored;
  let read: Written = null;
  const handler = new DismissPatternHandler(
    partial<TeamPatterns>({
      toChange: async () => {
        read = latest;

        if (!read) {
          throw new UnknownPatternError('pattern_1');
        }

        return {
          viewer: partial<Awaited<ReturnType<TeamPatterns['seen']>>['viewer']>({
            by: UserId.of('user_1'),
          }),
          pattern: read,
        };
      },
    }),
    partial<PatternRepository>({
      save: async (each) => {
        const writer = writers.shift();

        if (writer && latest) {
          latest = writer(latest);
        }

        if (read !== latest) {
          throw new PatternVersionConflictError();
        }

        latest = each;
        saved.push(each);
      },
    }),
    partial<WorkPort>({
      note: async (taskId) => {
        noted.push(taskId.value);
      },
    }),
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
  );

  return { handler, saved, noted };
};

const oneMore = (id: string) => (latest: Pattern) =>
  latest.joined(memberOf(id, 'task_9', NOW), true);

const command = (reason: string | null) =>
  new DismissPatternCommand('team_1', 'pattern_1', 'user_1', reason);

describe('dismissing a pattern (DOP-39)', () => {
  it('tells the maintenance task a filed pattern was dismissed, and why', async () => {
    const noted: string[][] = [];
    const filed = aFiledPattern('pattern_filed', NOW);
    const { handler, saved, seen } = dismissing(filed, async (taskId, text) => {
      noted.push([taskId.value, text]);
    });

    await handler.execute(command('Fixed by hand'));

    expect(seen).toEqual([['team_1', 'pattern_1', 'user_1', 'dismiss']]);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      state: 'dismissed',
      dismissal: {
        by: UserId.of('user_1'),
        at: NOW,
        reason: 'Fixed by hand',
      },
    });
    expect(noted).toEqual([
      [
        'fix_pattern_filed',
        'A person dismissed the pattern this task fixes: Fixed by hand',
      ],
    ]);
  });

  it('notes no task for a pattern that waited for the team', async () => {
    const noted: string[] = [];
    const { handler, saved } = dismissing(
      aSurfacedPattern('pattern_waiting', NOW),
      async (_taskId, text) => {
        noted.push(text);
      },
    );

    await handler.execute(command(null));

    expect(saved.map((each) => each.state)).toEqual(['dismissed']);
    expect(noted).toEqual([]);
  });

  it('refuses one that was dismissed already, and changes nothing', async () => {
    const noted: string[] = [];
    const { handler, saved } = dismissing(
      aSurfacedPattern('pattern_waiting', NOW).dismissed(
        UserId.of('user_2'),
        NOW,
      ),
      async (_taskId, text) => {
        noted.push(text);
      },
    );

    await expect(handler.execute(command(null))).rejects.toMatchObject({
      name: 'TranslatedDomainError',
      message:
        'A pattern is dismissed only while it waits for the team or its maintenance task, and this one is dismissed.',
    });
    expect([saved, noted]).toEqual([[], []]);
  });
});

describe('dismissing a pattern while Spotlight writes it too', () => {
  it('dismisses it as it is by then, with the correction that joined it, and tells its task once', async () => {
    const { handler, saved, noted } = racing(aFiledPattern('pattern_1', NOW), [
      oneMore('corr_new'),
    ]);

    await handler.execute(command('Fixed by hand'));

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      state: 'dismissed',
      dismissal: { by: UserId.of('user_1'), reason: 'Fixed by hand' },
    });
    expect(saved[0]?.members.map((each) => each.correctionId.value)).toContain(
      'corr_new',
    );
    expect(noted).toEqual(['fix_pattern_1']);
  });

  it('tells the task it was filed to in between', async () => {
    const { handler, saved, noted } = racing(
      aSurfacedPattern('pattern_1', NOW),
      [() => aFiledPattern('pattern_1', NOW)],
    );

    await handler.execute(command(null));

    expect(saved.map((each) => each.state)).toEqual(['dismissed']);
    expect(noted).toEqual(['fix_pattern_1']);
  });

  it.each([
    {
      meanwhile: 'its fix merged',
      by: () => aFixingPattern('pattern_1', NOW),
      says: 'A pattern is dismissed while fixing only when it settles from when it surfaced.',
    },
    {
      meanwhile: 'another person dismissed it',
      by: (latest: Pattern) => latest.dismissed(UserId.of('user_2'), NOW),
      says: 'A pattern is dismissed only while it waits for the team or its maintenance task, and this one is dismissed.',
    },
    {
      meanwhile: 'it was withdrawn',
      by: () => null,
      says: 'Pattern pattern_1 not found on this team.',
    },
  ])(
    'refuses it, says why and tells no task when $meanwhile',
    async ({ by, says }) => {
      const { handler, saved, noted } = racing(
        aFiledPattern('pattern_1', NOW),
        [by],
      );

      await expect(handler.execute(command(null))).rejects.toMatchObject({
        name: 'TranslatedDomainError',
        message: says,
      });
      expect([saved, noted]).toEqual([[], []]);
    },
  );

  it('asks the person to reload once others wrote it before each of three tries', async () => {
    const { handler, saved, noted } = racing(aFiledPattern('pattern_1', NOW), [
      oneMore('corr_a'),
      oneMore('corr_b'),
      oneMore('corr_c'),
    ]);

    await expect(handler.execute(command(null))).rejects.toMatchObject({
      kind: 'conflict',
      message: new PatternVersionConflictError().message,
    });
    expect([saved, noted]).toEqual([[], []]);
  });
});
