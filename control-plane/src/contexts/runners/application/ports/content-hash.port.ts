export const CONTENT_HASH = Symbol('RUNNERS_CONTENT_HASH');

export interface ContentHashPort {
  sha256(text: string): string;
}
