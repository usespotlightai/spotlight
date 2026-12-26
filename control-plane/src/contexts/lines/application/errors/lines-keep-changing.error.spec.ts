import { LinesKeepChangingError } from '@lines/application/errors/lines-keep-changing.error';
import { httpExceptionOf } from '@platform/http/filters/application-error.filter';
import { describe, expect, it } from 'vitest';

describe('lines that keep changing', () => {
  // The web app drops a save that a 409 answers, and sends one again that a 503 answers.
  it('are answered with 503, so that the request is sent again', () => {
    const error = new LinesKeepChangingError(['line_1']);

    expect(error.kind).toBe('unavailable');
    expect(httpExceptionOf(error).getStatus()).toBe(503);
  });

  it('are named', () => {
    const error = new LinesKeepChangingError(['line_1', 'line_2']);

    expect(error.lineIds).toEqual(['line_1', 'line_2']);
    expect(error.message).toBe(
      'Lines line_1, line_2 kept changing while Spotlight read them. Please try again.',
    );
  });
});
