import { ReceivedJsonPipe } from '@platform/http/pipes/received-json.pipe';
import { JsonTooDeepError } from '@platform/persistence/json-too-deep.error';
import { JsonTooLargeError } from '@platform/persistence/json-too-large.error';
import { describe, expect, it } from 'vitest';

const nested = (levels: number): unknown =>
  JSON.parse('['.repeat(levels) + ']'.repeat(levels));

describe('a received JSON', () => {
  const pipe = new ReceivedJsonPipe();

  it.each([[undefined], [null], [{ a: [1, 'b'] }], [nested(1_000)]])(
    'passes as it is',
    (value) => {
      expect(pipe.transform(value)).toBe(value);
    },
  );

  it('is refused with more levels than can be stored', () => {
    expect(() => pipe.transform(nested(1_001))).toThrow(JsonTooDeepError);
    expect(() => pipe.transform(nested(6_000))).toThrow(JsonTooDeepError);
  });

  it('is refused with more bytes than can be stored, counted as they are stored', () => {
    const quotes = 2;
    const most = 128 * 1024 * 1024 - quotes;

    expect(() => pipe.transform('é'.repeat(most / 2))).not.toThrow();
    expect(() => pipe.transform(`${'é'.repeat(most / 2)}a`)).toThrow(
      JsonTooLargeError,
    );
  });
});
