import type {
  HarnessCatalogueEntry,
  HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const launch = partial<HarnessLaunchPort>({
  catalogue: () => [
    partial<HarnessCatalogueEntry>({
      id: 'claude-code',
      harnessKeys: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
    }),
    partial<HarnessCatalogueEntry>({
      id: 'codex',
      harnessKeys: ['CODEX_API_KEY', 'OPENAI_API_KEY'],
    }),
    partial<HarnessCatalogueEntry>({
      id: 'opencode',
      harnessKeys: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'],
    }),
  ],
});

const held = (names: readonly string[]) => {
  const namesIn = vi.fn(async () => names);

  return {
    namesIn,
    subject: new HeldHarnessKeys(launch, {
      namesIn,
      sandboxSecrets: async () => [],
    }),
  };
};

describe('HeldHarnessKeys', () => {
  it('names the keys of one harness that the workspace holds as secrets', async () => {
    const { subject, namesIn } = held([
      'ANTHROPIC_API_KEY',
      'LINEAR_API_KEY',
      'OPENAI_API_KEY',
    ]);

    expect(
      (await subject.of(WORKSPACE, HarnessId.of('claude-code'))).map(
        (each) => each.value,
      ),
    ).toEqual(['ANTHROPIC_API_KEY']);
    expect(namesIn).toHaveBeenCalledWith('ws_1');
  });

  it('names the keys of every harness that the workspace holds, once and sorted', async () => {
    const { subject } = held([
      'OPENAI_API_KEY',
      'LINEAR_API_KEY',
      'ANTHROPIC_API_KEY',
    ]);

    expect(
      (await subject.inWorkspace(WORKSPACE)).map((each) => each.value),
    ).toEqual(['ANTHROPIC_API_KEY', 'OPENAI_API_KEY']);
  });

  it('reads no secrets for a harness it does not know', async () => {
    const { subject, namesIn } = held(['ANTHROPIC_API_KEY']);

    expect(await subject.of(WORKSPACE, HarnessId.of('aider'))).toEqual([]);
    expect(namesIn).not.toHaveBeenCalled();
  });

  it('names the harnesses that take a secret as their key', () => {
    const { subject } = held([]);

    expect(subject.keyedBy('ANTHROPIC_API_KEY')).toEqual([
      HarnessId.of('claude-code'),
      HarnessId.of('opencode'),
    ]);
    expect(subject.keyedBy('LINEAR_API_KEY')).toEqual([]);
  });

  it('names the keys of every harness in the catalogue, held or not', () => {
    expect(held([]).subject.names()).toEqual([
      'ANTHROPIC_API_KEY',
      'CLAUDE_CODE_OAUTH_TOKEN',
      'CODEX_API_KEY',
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'OPENAI_API_KEY',
    ]);
  });
});
