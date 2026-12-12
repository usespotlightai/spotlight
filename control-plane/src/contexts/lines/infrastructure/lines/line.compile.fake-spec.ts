import { CANARY_TERMS_FOR_SPECS } from '@lines/application/ports/canary-terms.fake-spec';
import type { ParsedLine } from '@lines/application/ports/line-compiler.port';
import { compileLine as compileUnder } from '@lines/infrastructure/lines/line.compile';

// Compiles a line under the canary terms replays publishes, as the wired compiler does.
export const compileLine = (input: unknown): ParsedLine =>
  compileUnder(input, CANARY_TERMS_FOR_SPECS);
