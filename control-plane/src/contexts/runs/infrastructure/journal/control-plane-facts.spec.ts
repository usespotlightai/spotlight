import {
  controlPlaneFactsOf,
  encodedFacts,
  journalEntryText,
} from '@runs/infrastructure/journal/control-plane-facts';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-11-07T10:00:00.000Z');

describe('control-plane journal facts', () => {
  it('reads back the facts it stored', () => {
    const call = {
      attempt: 2,
      hook: 'freeze',
      step: 'ask',
      kind: 'request' as const,
      target: 'https://hooks.example.com',
      request: { a: 1 },
      response: null,
      status: null,
      failed: true,
      startedAt: AT,
      ms: 40,
      note: null,
    };

    expect(
      controlPlaneFactsOf({
        type: 'hook.called',
        data: encodedFacts({ type: 'hook.called', at: AT, call }),
      }),
    ).toEqual({ type: 'hook.called', call });
    expect(
      controlPlaneFactsOf({
        type: 'run.paused',
        data: encodedFacts({ type: 'run.paused', at: AT, resumesAtOnce: true }),
      }),
    ).toEqual({ type: 'run.paused', resumesAtOnce: true });
  });

  it('words a move to the host’s updated runner in one line', () => {
    const data = encodedFacts({ type: 'runner.updated', at: AT });

    expect(controlPlaneFactsOf({ type: 'runner.updated', data })).toEqual({
      type: 'runner.updated',
    });
    expect(
      journalEntryText({ type: 'runner.updated', message: null, data }),
    ).toBe('Moved to the updated runner.');
  });

  it('reads back what a tool reported its model used, and words it', () => {
    const call = {
      attempt: 1,
      tool: 'clairic.extract',
      integration: 'clairic',
      hook: 'core/triage',
      model: 'clairic-1',
      inputTokens: 900,
      outputTokens: null,
      cost: { amount: 0.0009, currency: 'USD' },
    };
    const data = encodedFacts({ type: 'tool.metered', at: AT, call });

    expect(controlPlaneFactsOf({ type: 'tool.metered', data })).toEqual({
      type: 'tool.metered',
      call,
    });
    expect(
      journalEntryText({ type: 'tool.metered', message: null, data }),
    ).toBe('clairic.extract used clairic-1');
  });

  it('reads no model use whose counts or cost are out of range', () => {
    const stored = (over: object) =>
      Buffer.from(
        JSON.stringify({
          attempt: 1,
          tool: 'clairic.extract',
          integration: 'clairic',
          hook: null,
          model: null,
          inputTokens: 9,
          outputTokens: 1,
          cost: null,
          ...over,
        }),
        'utf8',
      ).toString('base64');

    for (const over of [
      { inputTokens: -1 },
      { outputTokens: 1.5 },
      { cost: { amount: -1, currency: 'USD' } },
      { cost: { amount: 1, currency: 'usd' } },
    ]) {
      expect(
        controlPlaneFactsOf({ type: 'tool.metered', data: stored(over) }),
      ).toEqual({ type: 'unreadable', entryType: 'tool.metered' });
    }
  });

  it('names an entry whose facts do not read as unreadable', () => {
    const broken = Buffer.from('{"failure":', 'utf8').toString('base64');

    expect(
      controlPlaneFactsOf({ type: 'provision.failed', data: broken }),
    ).toEqual({ type: 'unreadable', entryType: 'provision.failed' });
    expect(
      journalEntryText({ type: 'run.paused', message: null, data: null }),
    ).toBe('Unreadable journal entry · run.paused');
  });

  it('keeps the message an entry came with, and words no runner entry', () => {
    expect(
      journalEntryText({ type: 'output', message: 'hello', data: null }),
    ).toBe('hello');
    expect(
      journalEntryText({ type: 'output', message: null, data: null }),
    ).toBeUndefined();
  });
});
