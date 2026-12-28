import type { ProposeSearchCandidateCommand } from '@replays/application/commands/propose-search-candidate.command';
import type { SearchCandidateProposed } from '@replays/application/dto/replay-outcomes.dto';
import type {
  LinesPort,
  StationView,
} from '@replays/application/ports/lines.port';
import type { PeoplePort } from '@replays/application/ports/people.port';
import type { LiveCandidates } from '@replays/application/services/live-candidates.service';
import type { SearchRunDispatching } from '@replays/application/services/search-run-dispatch.service';
import type { StationSourceDrifts } from '@replays/application/services/source-drifts.service';
import type {
  StationConfigs,
  ValidatedCandidate,
} from '@replays/application/services/station-configs.service';
import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchRunNotActiveError } from '@replays/domain/exceptions/search-run-not-active.error';
import { UnknownStationError } from '@replays/domain/exceptions/unknown-station.error';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { inTheFormOf } from '@replays/domain/services/field-comparison';
import { searchedProposalOf } from '@replays/domain/services/searched-proposal';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import type { KeptFinding } from '@replays/domain/value-objects/hiding-finding';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SourceDrift } from '@replays/domain/value-objects/source-drift';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationPath } from '@replays/domain/value-objects/station-path.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const textOf = (raw: unknown): string => (typeof raw === 'string' ? raw : '');

interface Proposal {
  readonly name: CandidateName;
  readonly hypothesis: Hypothesis;
  readonly hiding: readonly KeptFinding[];
  readonly validated: Extract<ValidatedCandidate, { ok: true }>;
}

type Unwritable = Extract<SourceDrift, { kind: 'unwritable' }>;

const unwritableProblem = ({
  path,
  repository,
  reason,
}: Unwritable): ConfigurationProblem =>
  ConfigurationProblem.of({
    path: '',
    at: FieldPath.of(['station']),
    reason: `can't be written into ${path} in ${repository}, so Spotlight doesn't replay it. A person would be told: “${reason}” Don't edit that file yourself: propose a change that leaves this part as it is`,
  });

export class ProposeSearchCandidateHandler implements CommandHandlerPort<
  ProposeSearchCandidateCommand,
  SearchCandidateProposed
> {
  constructor(
    private readonly people: PeoplePort,
    private readonly lines: LinesPort,
    private readonly configs: StationConfigs,
    private readonly drifts: StationSourceDrifts,
    private readonly searchRuns: SearchRunDispatching,
    private readonly searches: SearchRepository,
    private readonly candidates: CandidateRepository,
    private readonly replays: ReplayRepository,
    private readonly snapshots: LiveCandidates,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(
    command: ProposeSearchCandidateCommand,
  ): Promise<SearchCandidateProposed> {
    try {
      const run = RunId.of(command.runId);
      const leased = await this.searchRuns.leasedSearchRun(
        run,
        command.runnerId,
      );
      const seen = leased ? await this.searches.find(leased.searchId) : null;

      if (!seen) {
        throw new SearchRunNotActiveError();
      }

      const already = this.proposedBy(seen, run, textOf(command.name));

      if (already) {
        return already;
      }

      const { lineId, stationId } = seen.station;
      const station = await this.lines.station(lineId, stationId);
      const teamKey = await this.people.teamKey(seen.teamId);
      const seed = firstOf(
        await this.candidates.findMany([seen.seed.candidateId]),
      );
      const validated = await this.configs.validate(
        lineId,
        stationId,
        seed ? inTheFormOf(seed.block, command.station) : command.station,
      );

      if (!station || !nonEmpty(teamKey) || !seed || !validated) {
        throw new UnknownStationError(stationId.value);
      }

      const proposal = searchedProposalOf({
        name: textOf(command.name),
        hypothesis: textOf(command.hypothesis),
        seed,
        proposed: validated,
        askedAbout: seen.asks.map((each) => each.hypothesis.value),
        removable: seen.aim?.unused ?? [],
        keep: seen.keep,
        ...(seen.aim && validated.ok
          ? {
              aimed: {
                aim: seen.aim,
                changes: validated.changedFrom.changes,
                rung: seen.nextRung,
              },
            }
          : {}),
      });

      if (!proposal.ok || !validated.ok) {
        await this.rejected(seen, run);

        return {
          outcome: 'invalid',
          problems: proposal.ok ? [] : proposal.problems,
        };
      }

      const unwritable = await this.unwritable(seen, validated.block);

      if (unwritable) {
        await this.rejected(seen, run, unwritable.reason);

        return {
          outcome: 'invalid',
          problems: [unwritableProblem(unwritable)],
        };
      }

      return await this.acceptProposal(seen, run, station, teamKey, {
        name: proposal.name,
        hypothesis: proposal.hypothesis,
        hiding: proposal.hiding,
        validated,
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // Replays of a change that can't become a pull request would be paid for nothing, unless somebody asked for the search. Where the file takes no edit at all, or differs from the live config, a person searches knowing that, and the pick waits for the file.
  private async unwritable(
    search: Search,
    block: StationBlock,
  ): Promise<Unwritable | null> {
    if (search.somebodyAskedForIt) {
      return null;
    }

    const { lineId, stationId } = search.station;
    const drift = await this.drifts.of(lineId, stationId, block);

    return drift.kind === 'unwritable' &&
      (await this.drifts.of(lineId, stationId)).kind === 'matches'
      ? drift
      : null;
  }

  private proposedBy(
    search: Search,
    run: RunId,
    name: string,
  ): SearchCandidateProposed | null {
    const proposal = search
      .iterationOf(run)
      ?.proposals.find((each) => each.name.is(name));

    return proposal
      ? {
          outcome: 'proposed',
          candidateId: proposal.candidateId.value,
          name: proposal.name.value,
          replayId: proposal.replay.replayId.value,
        }
      : null;
  }

  private rejected(
    seen: Search,
    run: RunId,
    unwritable: string | null = null,
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const search = await this.searches.locked(seen.id);

      if (!search) {
        throw new SearchRunNotActiveError();
      }

      await this.searches.save(search.proposalRejected(run, unwritable));
    });
  }

  private async acceptProposal(
    seen: Search,
    run: RunId,
    station: StationView,
    teamKey: string,
    proposal: Proposal,
  ): Promise<SearchCandidateProposed> {
    const iteration = seen.iterationOf(run);
    const address = StationPath.of(teamKey, station.lineKey, station.key);

    if (!iteration || !address) {
      throw new SearchRunNotActiveError();
    }

    const candidate = this.searched(seen, proposal, address, {
      iteration: iteration.number,
      block: proposal.validated.block,
      at: this.clock.now(),
    });

    await this.snapshots.kept(candidate);

    try {
      const { proposed, accepted } = await this.transaction.inTransaction(
        async (): Promise<{
          proposed: SearchCandidateProposed;
          accepted: boolean;
        }> => {
          const search = await this.searches.locked(seen.id);

          if (!search) {
            throw new SearchRunNotActiveError();
          }

          const again = this.proposedBy(search, run, proposal.name.value);

          if (again) {
            return { proposed: again, accepted: false };
          }
          if (search.iterationOf(run)?.number !== iteration.number) {
            throw new SearchRunNotActiveError();
          }

          const replayId = ReplayId.of(this.ids.generate());
          const seedRan =
            (await this.replays.find(search.seed.replay.replayId))
              ?.ranOriginals ?? null;

          await this.searches.save(
            search.acceptProposal(
              run,
              { candidateId: candidate.id, name: proposal.name, replayId },
              seedRan,
            ),
          );

          return {
            proposed: {
              outcome: 'proposed' as const,
              candidateId: candidate.id.value,
              name: proposal.name.value,
              replayId: replayId.value,
            },
            accepted: true,
          };
        },
      );

      if (!accepted) {
        await this.snapshots.release(candidate);
      }

      return proposed;
    } catch (error) {
      await this.snapshots.release(candidate);
      throw error;
    }
  }

  private searched(
    search: Search,
    proposal: Proposal,
    address: StationPath,
    made: { iteration: number; block: StationBlock; at: Date },
  ): Candidate {
    return Candidate.fromSearch({
      id: CandidateId.of(this.ids.generate()),
      station: search.station,
      address,
      name: proposal.name.value,
      block: made.block,
      fingerprint: proposal.validated.fingerprint,
      hashes: proposal.validated.hashes,
      scoring: proposal.validated.scoring,
      changedFrom: proposal.validated.changedFrom,
      search: {
        searchId: search.id,
        iteration: made.iteration,
        hypothesis: proposal.hypothesis,
        hiding: proposal.hiding,
      },
      at: made.at,
    });
  }
}
