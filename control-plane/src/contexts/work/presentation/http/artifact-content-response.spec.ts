import type { ArtifactFormat } from '@work/domain/value-objects/artifact-format';
import { artifactContentHeaders } from '@work/presentation/http/artifact-content-response';
import { describe, expect, it } from 'vitest';

const headers = (
  format: ArtifactFormat,
  contentType = 'text/html',
  download = false,
) =>
  artifactContentHeaders({
    bytes: new Uint8Array(3),
    format,
    contentType,
    fileName: "it's 1.html",
    download,
  });

describe('artifactContentHeaders', () => {
  it('runs a page as nobody, without a network', () => {
    const policy = headers('page')['Content-Security-Policy'] ?? '';

    expect(policy).toContain('sandbox allow-scripts;');
    expect(policy).not.toContain('allow-same-origin');
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("frame-ancestors 'self'");
  });

  it.each([
    ['page', 'text/html', 'text/html; charset=utf-8', 'inline'],
    ['markdown', 'text/markdown', 'text/plain; charset=utf-8', 'inline'],
    ['text', 'text/html', 'text/plain; charset=utf-8', 'inline'],
    ['image', 'image/png', 'image/png', 'inline'],
    ['file', 'application/pdf', 'application/octet-stream', 'attachment'],
  ] as const)('sends a %s of type %s as %s, %s', (format, type, sent, how) => {
    expect(headers(format, type)).toMatchObject({
      'Content-Type': sent,
      'Content-Disposition': `${how}; filename*=UTF-8''it%27s%201.html`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
  });

  it('saves a page that is downloaded', () => {
    expect(headers('page', 'text/html', true)['Content-Disposition']).toMatch(
      /^attachment;/,
    );
  });
});
