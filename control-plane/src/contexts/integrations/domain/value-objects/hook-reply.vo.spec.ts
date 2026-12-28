import { HookReply } from '@integrations/domain/value-objects/hook-reply.vo';
import { describe, expect, it } from 'vitest';

describe('HookReply', () => {
  it('succeeds on any 2xx answer', () => {
    expect(HookReply.answered(204, null).succeeded).toBe(true);
    expect(HookReply.answered(200, { ok: true }).failure('why')).toBeNull();
  });

  it('denies only through a 2xx answer that says deny', () => {
    expect(
      HookReply.answered(200, { deny: '  drops a column  ' }).denyReason,
    ).toBe('drops a column');
    expect(
      HookReply.answered(422, { deny: 'drops a column' }).denyReason,
    ).toBeNull();
    expect(HookReply.answered(200, ['deny']).denyReason).toBeNull();
  });

  it.each([[undefined], [null], [false], ['']])(
    'goes on where deny is %j',
    (deny) => {
      expect(HookReply.answered(200, { deny }).denyReason).toBeNull();
      expect(HookReply.answered(200, {}).denyReason).toBeNull();
    },
  );

  it.each([[true], [' '], [0], [1], [[]], [{ secret: 'x' }]])(
    'denies where deny is %j, without showing it',
    (deny) => {
      expect(HookReply.answered(200, { deny }).denyReason).toBe(
        'The hook gave no reason.',
      );
      expect(HookReply.answered(422, { deny }).denyReason).toBeNull();
    },
  );

  it('decides on the whole answer, whatever is kept of it', () => {
    const reply = HookReply.answered(200, { deny: 'no' }, '{"den');

    expect(reply.denyReason).toBe('no');
    expect(reply.kept).toBe('{"den');
    expect(HookReply.answered(200, { deny: 'no' }).kept).toEqual({
      deny: 'no',
    });
  });

  it('gives a reason of at most 16,384 characters', () => {
    expect(
      HookReply.answered(200, { deny: 'x'.repeat(20_000) }).denyReason,
    ).toHaveLength(16_384);
  });

  it('fails where the answer goes on after what was read, and is not tried again', () => {
    const failure = HookReply.cutShort(200, '{"den').failure('why');

    expect(failure).toMatchObject({ code: 'too-large', reason: 'why' });
    expect(failure?.retry.nextAttemptAt(1, new Date())).toBeNull();
    expect(HookReply.cutShort(200, '{"den').denyReason).toBeNull();
    expect(HookReply.cutShort(503, '{"den').failure('why')?.code).toBe(
      'server-error',
    );
  });

  it('fails where nobody can read the answer, and is not tried again', () => {
    const failure = HookReply.unreadable(200, '{"den').failure('why');

    expect(failure).toMatchObject({ code: 'errored', reason: 'why' });
    expect(failure?.retry.nextAttemptAt(1, new Date())).toBeNull();
    expect(HookReply.unreadable(200, '{"den').denyReason).toBeNull();
    expect(HookReply.unreadable(503, '{"den').failure('why')?.code).toBe(
      'server-error',
    );
  });

  it('is not the same as one that was cut short, or of which less is kept', () => {
    expect(
      HookReply.answered(200, null).equals(HookReply.cutShort(200, null)),
    ).toBe(false);
    expect(
      HookReply.answered(200, 'abc').equals(
        HookReply.answered(200, 'abc', 'a'),
      ),
    ).toBe(false);
    expect(
      HookReply.answered(200, { a: 1 }).equals(
        HookReply.answered(200, { a: 1 }),
      ),
    ).toBe(true);
  });

  it('fails as unreachable when nothing answered', () => {
    expect(HookReply.unanswered().failure('timed out')).toMatchObject({
      code: 'unreachable',
      reason: 'timed out',
    });
  });

  it('fails by what the endpoint answered', () => {
    expect(HookReply.answered(503, null).failure('why')?.code).toBe(
      'server-error',
    );
    expect(HookReply.answered(429, null).failure('why')?.code).toBe(
      'throttled',
    );
    expect(HookReply.answered(404, null).failure('why')?.code).toBe('rejected');
  });
});
