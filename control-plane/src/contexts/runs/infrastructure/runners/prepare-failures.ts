import type { PrepareFailuresPort } from '@runs/application/ports/prepare-failures.port';

// Git says "git fetch in <repo>: exit status 128: … The requested URL returned error: 403", or names the network error it met on the way.
const FETCHING = /\bgit (?:fetch|clone|pull)\b/i;

const PASSING: readonly RegExp[] = [
  /\breturned error: (?:403|408|429|5\d\d)\b/i,
  /\bHTTP (?:403|408|429|5\d\d)\b/,
  /\bCould not resolve host\b/i,
  /\bFailed to connect to\b/i,
  /\bConnection (?:timed out|reset|refused)\b/i,
  /\bOperation timed out\b/i,
  /\bRPC failed\b/i,
  /\bearly EOF\b/i,
  /\bremote end hung up unexpectedly\b/i,
  /\bTLS connection was non-properly terminated\b/i,
  // A clone that borrowed from the host's mirror and came out without objects its checkout needs (R11-P3-63).
  /\bunable to parse commit\b/i,
  /\bClone succeeded, but checkout failed\b/i,
  /\bdid not send all necessary objects\b/i,
  /\bmissing (?:blob|tree|commit) object\b/i,
  /\bunable to read tree\b/i,
];

export class PrepareFailures implements PrepareFailuresPort {
  showsAPassingFetchFailure(message: string): boolean {
    return FETCHING.test(message) && PASSING.some((each) => each.test(message));
  }
}
