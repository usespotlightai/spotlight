import { UnlinkPatternHandler } from '@maintenance/application/commands/handlers/unlink-pattern.handler';
import { UnlinkPatternCommand } from '@maintenance/application/commands/unlink-pattern.command';
import type { PatternLinking } from '@maintenance/application/services/pattern-linking.service';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { aSurfacedPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const COMMAND = new UnlinkPatternCommand('team_1', 'pattern_1', 'user_1');

const PATTERN = aSurfacedPattern('pattern_1', new Date('2026-12-04T12:00:00Z'));

const unlinkingWith = (toChange: TeamPatterns['toChange']) => {
  const unlinked: string[] = [];
  const handler = new UnlinkPatternHandler(
    partial<TeamPatterns>({ toChange }),
    partial<PatternLinking>({
      unlink: async (id) => {
        unlinked.push(id.value);

        return PATTERN;
      },
    }),
  );

  return { handler, unlinked };
};

describe('unlinking a pattern a person chose', () => {
  it('unlinks the pattern they see', async () => {
    const seen: unknown[] = [];
    const { handler, unlinked } = unlinkingWith(
      async ({ teamId, patternId, viewerId }, action) => {
        seen.push([teamId, patternId, viewerId, action]);

        return {
          viewer: partial<Awaited<ReturnType<TeamPatterns['seen']>>['viewer']>(
            {},
          ),
          pattern: PATTERN,
        };
      },
    );

    await handler.execute(COMMAND);

    expect(seen).toEqual([['team_1', 'pattern_1', 'user_1', 'unlink']]);
    expect(unlinked).toEqual(['pattern_1']);
  });

  it('unlinks nothing for a person whose team has no such pattern, and says so', async () => {
    const { handler, unlinked } = unlinkingWith(async () => {
      throw new UnknownPatternError('pattern_1');
    });

    await expect(handler.execute(COMMAND)).rejects.toMatchObject({
      name: 'TranslatedDomainError',
      message: 'Pattern pattern_1 not found on this team.',
    });
    expect(unlinked).toEqual([]);
  });
});
