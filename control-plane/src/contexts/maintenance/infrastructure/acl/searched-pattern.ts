import type { SearchEvidence } from '@maintenance/domain/services/search-evidence';
import type { SearchedPattern } from '@replays/application/ports/station-search-requests.port';

// A pattern's evidence as replays take it, to compare a search or a check on.
export const searchedPatternOf = (
  evidence: SearchEvidence,
): SearchedPattern => ({
  code: evidence.code,
  shows: evidence.shows,
  gate: evidence.gate,
  proof: evidence.proof,
  unused: evidence.unused.map((each) => ({
    part: each.kind,
    name: each.name,
  })),
  tasks: evidence.tasks.map((each) => each.value),
  runs: evidence.runs.map((each) => ({
    runId: each.runId.value,
    taskId: each.taskId.value,
  })),
  recent: evidence.recent && { ...evidence.recent },
  countsToolErrors: evidence.countsToolErrors,
  lowersCost: evidence.lowersCost,
  claim: evidence.claim,
});
