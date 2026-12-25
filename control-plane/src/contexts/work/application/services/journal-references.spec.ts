import type { JournalStep } from '@runs/application/contracts/run-journal.contract';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { referencesUnder } from '@work/application/services/journal-references';
import { describe, expect, it } from 'vitest';

const MEMORY_FILES = { folder: '.spotlight/memory', extension: '.md' };

const step = (over: Partial<JournalStep>): Partial<JournalStep> => ({
  kind: 'tool',
  text: '',
  status: null,
  tool: null,
  detail: null,
  ms: 0,
  startedAt: new Date(),
  locations: [],
  input: null,
  output: null,
  change: null,
  ...over,
});

const journal = (steps: Partial<JournalStep>[]): JournalStep[] =>
  steps.map((each) => partial<JournalStep>(step(each)));

describe('what a run referred to under a folder', () => {
  it('finds the files a tool opened, by its title, its input and the locations it touched', () => {
    expect(
      referencesUnder(
        journal([
          { text: 'cat .spotlight/memory/team/M-3.md' },
          {
            text: 'Read',
            locations: [
              { path: '/workspace/.spotlight/memory/line/M-7.md', line: null },
            ],
          },
          {
            text: 'Terminal',
            input:
              '{"command":"cat .spotlight/memory/repositories/acme/web/app/(auth)/my file.ts/M-4.md"}',
          },
          {
            text: 'cat .spotlight/memory/repositories/acme/api/README.md/M-9.md && cat src/M-5.md',
          },
          {
            text: 'cat .spotlight/memory/repositories/acme/api/docs/M-3.md/M-12.md',
          },
        ]),
        MEMORY_FILES,
      ),
    ).toEqual([
      '.spotlight/memory/team/M-3.md',
      '.spotlight/memory/line/M-7.md',
      '.spotlight/memory/repositories/acme/web/app/(auth)/my file.ts/M-4.md',
      '.spotlight/memory/repositories/acme/api/README.md/M-9.md',
      '.spotlight/memory/repositories/acme/api/docs/M-3.md/M-12.md',
    ]);
  });

  it('never counts what a tool merely listed', () => {
    expect(
      referencesUnder(
        journal([
          {
            text: 'find .spotlight/memory',
            output:
              '.spotlight/memory/team/M-3.md\n.spotlight/memory/line/M-7.md',
          },
          { text: 'grep -rl retry .spotlight/memory' },
        ]),
        MEMORY_FILES,
      ),
    ).toEqual([]);
  });

  it('never reads the messages of the agent, only what its tools touched', () => {
    expect(
      referencesUnder(
        journal([
          { kind: 'message', text: 'See .spotlight/memory/team/M-3.md' },
        ]),
        MEMORY_FILES,
      ),
    ).toEqual([]);
  });

  it('reads a long line that names the folder many times quickly', () => {
    const text = '.spotlight/memory/a '.repeat(20_000);

    expect(
      cpuMsOf(() => {
        expect(referencesUnder(journal([{ text }]), MEMORY_FILES)).toEqual([]);
        expect(
          referencesUnder(
            journal([{ text: `${text}; cat .spotlight/memory/M-1.md` }]),
            MEMORY_FILES,
          ),
        ).toEqual(['.spotlight/memory/M-1.md']);
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
