import { DismissPatternCommand } from '@maintenance/application/commands/dismiss-pattern.command';
import { DismissPatternHandler } from '@maintenance/application/commands/handlers/dismiss-pattern.handler';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFiledPattern,
  aSurfacedPattern,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-04T12:00:00.000Z');

const dismissing = (pattern: Pattern, note: WorkPort['note']) => {
  const saved: Pattern[] = [];
  const handler = new DismissPatternHandler(
    partial<TeamPatterns>({
      seen: async () => ({
        viewer: partial<Awaited<ReturnType<TeamPatterns['seen']>>['viewer']>({
          by: UserId.of('user_1'),
        }),
        pattern,
      }),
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

  return { handler, saved };
};

const command = (reason: string | null) =>
  new DismissPatternCommand('team_1', 'pattern_1', 'user_1', reason);

describe('dismissing a pattern (DOP-39)', () => {
  it('tells the maintenance task a filed pattern was dismissed, and why', async () => {
    const noted: string[] = [];
    const filed = aFiledPattern('pattern_filed', NOW);
    const { handler, saved } = dismissing(filed, async (_taskId, text) => {
      noted.push(text);
    });

    await handler.execute(command('Fixed by hand'));

    expect(saved.map((each) => each.state)).toEqual(['dismissed']);
    expect(noted).toEqual([
      'A person dismissed the pattern this task fixes: Fixed by hand',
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

    await expect(handler.execute(command(null))).rejects.toBeInstanceOf(
      TranslatedDomainError,
    );
    expect([saved, noted]).toEqual([[], []]);
  });
});
