import { describe, expect, it } from 'vitest';

import { agentName, modelNameOf } from '@/lib/agent-choice';

const MODELS = [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }];

describe('modelNameOf', () => {
  it('names a listed model, and a model the harness doesn\u2019t list as written', () => {
    expect(modelNameOf(MODELS, 'claude-opus-5-5')).toBe('Claude Opus 5.5');
    expect(modelNameOf(MODELS, 'opus')).toBe('opus');
  });

  it('reads no model as the default', () => {
    expect(modelNameOf(MODELS, '')).toBe('Default model');
    expect(modelNameOf(MODELS, null)).toBe('Default model');
  });
});

describe('agentName', () => {
  it('keeps a model the harness doesn\u2019t list', () => {
    expect(
      agentName(
        {
          id: 'claude-code',
          name: 'Claude Code',
          models: MODELS,
          defaultModel: 'claude-opus-5-5',
          efforts: [],
        },
        'opus',
        '',
      ),
    ).toBe('Claude Code opus');
  });
});
