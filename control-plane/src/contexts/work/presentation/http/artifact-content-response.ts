import type { ArtifactContentDto } from '@work/application/dto/artifact.dto';

// The page runs its own scripts, but as nobody: it has no origin, no session and no network, and only Spotlight can frame it.
const CONTENT_POLICY = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ');

const typeOf = (content: ArtifactContentDto): string => {
  switch (content.format) {
    case 'page':
      return 'text/html; charset=utf-8';
    case 'markdown':
    case 'text':
      return 'text/plain; charset=utf-8';
    case 'image':
      return content.contentType.startsWith('image/')
        ? content.contentType
        : 'application/octet-stream';
    case 'file':
      return 'application/octet-stream';
  }
};

export const artifactContentHeaders = (
  content: ArtifactContentDto,
): Readonly<Record<string, string>> => ({
  'Content-Type': typeOf(content),
  'Content-Length': String(content.bytes.byteLength),
  'Content-Disposition': `${content.download || content.format === 'file' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(content.fileName).replaceAll("'", '%27')}`,
  'Content-Security-Policy': CONTENT_POLICY,
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'private, no-store',
});
