import { itemAt } from '@shared-kernel/domain/item-at';
import * as ts from 'typescript/ast';

import { AGGREGATE_TABLE_NAMES } from './aggregate-versions';
import {
  SNAPSHOT_FOREIGN_KEYS,
  SNAPSHOT_TABLE_NAMES,
  SNAPSHOT_VERSIONED_TABLES,
} from './drizzle-snapshot';
import { tableBindingsOf } from './drizzle-tables';
import {
  descendants,
  moduleSpecifiersOf,
  moduleTarget,
  type SourceFile,
  sourceFiles,
  withoutExtension,
} from './source-index';
import type { Violation } from './violation';

interface DeclaredWriters {
  readonly why: string;
  readonly childOf?: string;
  readonly writers: readonly string[];
}

const TABLE_WRITERS: Readonly<Record<string, DeclaredWriters>> = {
  applied_commit: {
    why: 'Lines ledger of the commit that applied each line version to a station, written from line events',
    writers: [
      'contexts/lines/infrastructure/persistence/drizzle/readers/applied-commits.reader.ts',
    ],
  },
  artifact_version: {
    why: 'the versions of an artifact, persisted with the Artifact',
    childOf: 'artifact',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/repositories/artifact.repository.ts',
    ],
  },
  attachment_claim: {
    why: 'Work ledger that holds each stored file to one task, chat or artifact, written by the repositories of tasks, chats, task proposals and artifacts',
    childOf: 'artifact, chat, task',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/attachment-claims.ts',
    ],
  },
  chat_reading: {
    why: 'Work ledger of when each person last read a chat that a team shares, written when they read it',
    childOf: 'chat',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/ledgers/chat-readings.ledger.ts',
    ],
  },
  chat_reply: {
    why: 'Work ledger of the last words of each run in a chat with a named agent, written when the run ends',
    childOf: 'chat',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/ledgers/chat-replies.ledger.ts',
    ],
  },
  chat_record: {
    why: 'Insights ledger of chats, written from chat events',
    writers: [
      'contexts/insights/infrastructure/persistence/drizzle/ledgers/chats.ledger.ts',
    ],
  },
  chat_run_spend: {
    why: 'Insights ledger of what each Agent chat run cost, written from run usage events',
    writers: [
      'contexts/insights/infrastructure/persistence/drizzle/ledgers/chats.ledger.ts',
    ],
  },
  configuration_change: {
    why: 'Identity audit projection of shared-kernel ConfigurationChange events (owner decision)',
    writers: [
      'contexts/identity/infrastructure/persistence/drizzle/configuration-audit.ts',
    ],
  },
  correction_without_run: {
    why: 'Maintenance ledger of corrections no run could take, kept with why so the line still counts them',
    writers: [
      'contexts/maintenance/infrastructure/persistence/drizzle/ledgers/corrections-without-run.ledger.ts',
    ],
  },
  deleted_task: {
    why: 'Insights tombstone ledger, so history keeps the names of deleted tasks',
    writers: [
      'contexts/insights/infrastructure/persistence/drizzle/ledgers/deletions.ledger.ts',
    ],
  },
  deleted_team: {
    why: 'Insights tombstone ledger, so history keeps the names of deleted teams',
    writers: [
      'contexts/insights/infrastructure/persistence/drizzle/ledgers/deletions.ledger.ts',
    ],
  },
  deleted_workspace: {
    why: 'Insights tombstone ledger, so history keeps the names of deleted workspaces',
    writers: [
      'contexts/insights/infrastructure/persistence/drizzle/ledgers/deletions.ledger.ts',
    ],
  },
  effect: {
    why: 'platform ledger of outside effects, so each happens at most once',
    writers: ['platform/effects/drizzle-effects.ts'],
  },
  event_delivery: {
    why: 'platform outbox bookkeeping of each delivery to a subscriber',
    writers: [
      'platform/events/event-delivery.ts',
      'platform/events/event-outbox.ts',
    ],
  },
  event_outbox: {
    why: 'platform transactional outbox of integration events, trimmed once delivered',
    writers: [
      'platform/events/event-outbox.ts',
      'platform/events/outbox-retention.ts',
    ],
  },
  gone_archive_holder: {
    why: 'Runs tombstones of the work that held working copy archives, so the removal job finds archives no later run restores',
    writers: [
      'contexts/runs/infrastructure/persistence/drizzle/ledgers/gone-archive-holders.ledger.ts',
    ],
  },
  idempotent_create: {
    why: 'platform ledger of idempotency keys for create requests',
    writers: ['platform/idempotency/drizzle-idempotent-creates.ts'],
  },
  judge_budget_wait: {
    why: 'Replays ledger of the judging each station waits to do on its line’s monthly search ceiling, one row a station, replaced or cleared each time the station’s judge is looked at',
    writers: [
      'contexts/replays/infrastructure/persistence/drizzle/ledgers/judge-budget-waits.ledger.ts',
    ],
  },
  judge_refusal: {
    why: 'Replays ledger of the latest refusal of each team judge’s run by runs, one row a team, replaced at each refusal and cleared with the team',
    writers: [
      'contexts/replays/infrastructure/persistence/drizzle/ledgers/judge-refusals.ledger.ts',
    ],
  },
  live_channel: {
    why: 'platform counter of the last live change sequence on each channel',
    writers: ['platform/live/drizzle-live-notice-log.ts'],
  },
  live_notice: {
    why: 'platform log of numbered live changes, replayed on reconnect and trimmed after a day',
    writers: ['platform/live/drizzle-live-notice-log.ts'],
  },
  live_pending_notice: {
    why: 'platform list of live changes that are not numbered yet, written with the change itself so a crash cannot lose them',
    writers: ['platform/live/drizzle-live-notice-log.ts'],
  },
  memory_revision: {
    why: 'Memory ledger of every revision of the memory files of a memory set, kept past the set so a run reads what stood as of its time; written beside the set',
    writers: [
      'contexts/memory/infrastructure/persistence/drizzle/repositories/memory-set.repository.ts',
    ],
  },
  memory_use: {
    why: 'append-only ledger of memory uses, persisted with RecordedMemoryUses (DECISIONS configuration-memory)',
    writers: [
      'contexts/memory/infrastructure/persistence/drizzle/repositories/memory-uses.ledger.ts',
    ],
  },
  oauth2_spent_nonce: {
    why: 'ledger of spent OAuth2 state nonces, refuses a replayed callback',
    writers: [
      'contexts/integrations/infrastructure/persistence/drizzle/ledgers/oauth2-spent-nonces.ledger.ts',
    ],
  },
  oidc_trust_usage: {
    why: 'last-used stamps of an OIDC trust, written on every exchange without loading the trust (DECISIONS r2-review-seams RS-16)',
    childOf: 'oidc_trust',
    writers: [
      'contexts/identity/infrastructure/persistence/drizzle/oidc-trust-usage.ts',
    ],
  },
  processed_event: {
    why: 'Work ledger of processed events, keeps reactions at most once per event',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/ledgers/processed-events.ledger.ts',
    ],
  },
  pull_request_fact: {
    why: 'Insights projection of pull request events',
    writers: [
      'contexts/insights/infrastructure/persistence/drizzle/projections/pull-request-facts.projection.ts',
    ],
  },
  replay_outcome: {
    why: 'documented projection of Replay.outcome(), written inside the Replay repository save (DECISIONS r3-an-10)',
    childOf: 'replay',
    writers: [
      'contexts/replays/infrastructure/persistence/drizzle/projections/replay-outcomes.projection.ts',
    ],
  },
  replay_judge_spend: {
    why: 'Replays ledger of what judging the runs of a station’s calibration outside a search cost, written from assist session spend events and deleted with its replay',
    childOf: 'replay',
    writers: [
      'contexts/replays/infrastructure/persistence/drizzle/ledgers/replay-judge-spends.ledger.ts',
    ],
  },
  review_delivery: {
    why: 'Change Review queue of leased deliveries to GitHub, work items and no aggregate',
    writers: [
      'contexts/change-review/infrastructure/persistence/drizzle/repositories/review-deliveries.repository.ts',
    ],
  },
  pull_request_being_opened: {
    why: 'Work ledger of the branches whose pull request is being opened, so no push adds a file its hooks are not told about; a mark ends with its opening, and counts for five minutes at most',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/ledgers/pull-requests-being-opened.ledger.ts',
    ],
  },
  push_answer: {
    why: 'Work ledger of what the hooks said to a push onto an open pull request, kept for ten minutes, so the same push asks them once',
    childOf: 'task',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/ledgers/push-answers.ledger.ts',
    ],
  },
  pull_request_opening_hold: {
    why: 'Work ledger of pull requests GitHub’s API limit kept runs from opening, until Spotlight opens them once it resets',
    childOf: 'task',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/ledgers/pull-request-opening-holds.ledger.ts',
    ],
  },
  repository_visibility: {
    why: 'GitHub cache of whether a repository is public, kept fresh by webhooks and re-checks',
    writers: [
      'contexts/github/infrastructure/persistence/drizzle/ledgers/repository-visibility.ledger.ts',
    ],
  },
  reviews_backfilled: {
    why: 'Maintenance marker of how far the backfill of missed reviews got, so a later start reads only newer reviews',
    writers: [
      'contexts/maintenance/infrastructure/persistence/drizzle/ledgers/reviews-backfilled.ledger.ts',
    ],
  },
  run_connection: {
    why: 'Runs append-only ledger of the connections a run made',
    writers: [
      'contexts/runs/infrastructure/persistence/drizzle/ledgers/run-connections.ledger.ts',
    ],
  },
  run_fact: {
    why: 'Insights CQRS read side of runs (sanctioned)',
    writers: [
      'contexts/insights/infrastructure/persistence/drizzle/projections/run-facts.projection.ts',
    ],
  },
  run_journal_entry: {
    why: 'Runs append-only journal the runner reports',
    writers: [
      'contexts/runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger.ts',
    ],
  },
  run_usage: {
    why: 'Runs ledger of model usage per run, appended when a run ends; a rebuild counts its spend from the journal where it was not kept',
    writers: [
      'contexts/runs/infrastructure/persistence/drizzle/ledgers/run-usages.ledger.ts',
    ],
  },
  run_session_total: {
    why: 'Runs ledger of what each harness session had cost when a run ended, written with the usage of the run',
    childOf: 'run',
    writers: [
      'contexts/runs/infrastructure/persistence/drizzle/ledgers/run-usages.ledger.ts',
    ],
  },
  run_usage_due: {
    why: 'Runs queue of the ended runs whose usage is not recorded yet, noted as a run ends and cleared as its usage is recorded',
    childOf: 'run',
    writers: [
      'contexts/runs/infrastructure/persistence/drizzle/ledgers/run-usages.ledger.ts',
    ],
  },
  run_usage_sweep: {
    why: 'Runs marker that the ended runs without usage were swept into the due queue once, so a later deploy does not sweep them again',
    writers: [
      'contexts/runs/infrastructure/persistence/drizzle/ledgers/run-usages.ledger.ts',
    ],
  },
  run_wait: {
    why: 'Runs ledger of why a queued run waits, noted without raising the version of the run',
    childOf: 'run',
    writers: [
      'contexts/runs/infrastructure/persistence/drizzle/ledgers/run-waits.ledger.ts',
    ],
  },
  search_judge_spend: {
    why: 'Replays ledger of what judging each search’s replay runs cost, written from assist session spend events and deleted with its search',
    childOf: 'replay_search',
    writers: [
      'contexts/replays/infrastructure/persistence/drizzle/ledgers/search-judge-spends.ledger.ts',
    ],
  },
  secret_data_key: {
    why: 'per-workspace data keys of the secrets envelope encryption',
    writers: ['contexts/secrets/infrastructure/crypto/workspace-keys.ts'],
  },
  secret_value: {
    why: 'the encrypted secret values, written by the store and not by the Secret aggregate (DECISIONS r2-review-seams RS-16)',
    childOf: 'secret',
    writers: [
      'contexts/secrets/infrastructure/store/encrypted-secret.store.ts',
    ],
  },
  signup_survey: {
    why: 'answers of the signup survey, stored beside the workspace and no part of the Workspace aggregate (DECISIONS r2-review-seams RS-16)',
    childOf: 'workspace',
    writers: [
      'contexts/identity/infrastructure/persistence/drizzle/signup-surveys.ts',
    ],
  },
  snapshot_removal: {
    why: 'Runs queue of the snapshots of removed archives, which a host of the store deletes',
    writers: [
      'contexts/runs/infrastructure/persistence/drizzle/ledgers/snapshot-removals.ledger.ts',
    ],
  },
  task_draft_state: {
    why: 'Yjs state of a shared task draft, written by the collaboration server',
    writers: [
      'contexts/work/infrastructure/collab/drizzle-task-draft-states.ts',
    ],
  },
  team_run_spend: {
    why: 'Insights ledger of what the runs Spotlight ran for a team cost outside its stations and Agent chats, written from run usage events',
    writers: [
      'contexts/insights/infrastructure/persistence/drizzle/ledgers/team-run-spend.ledger.ts',
    ],
  },
  team_welcome: {
    why: 'Work ledger that sends the team welcome once',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/ledgers/team-welcomes.ledger.ts',
    ],
  },
  tool_use: {
    why: 'Work append-only ledger of tool uses',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/ledgers/tool-uses.ledger.ts',
    ],
  },
  turn_retake: {
    why: 'Work ledger of turn retake claims, a compare-and-set guard per threshold',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/ledgers/turn-retakes.ledger.ts',
    ],
  },
  used_token: {
    why: 'Runners ledger of spent single-use tokens',
    writers: [
      'contexts/runners/infrastructure/persistence/drizzle/ledgers/used-tokens.ledger.ts',
    ],
  },
  verification_send: {
    why: 'Identity rate-limit ledger of verification sends',
    writers: [
      'contexts/identity/infrastructure/persistence/drizzle/ledgers/verification-send.ledger.ts',
    ],
  },
  work_line: {
    why: 'Work local projection of Lines, row-locked by the station deletion guard',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/projections/work-stations.projection.ts',
      'contexts/work/infrastructure/persistence/drizzle/station-deletion.guard.ts',
    ],
  },
  work_station: {
    why: 'Work local projection of Lines stations, row-locked by the station deletion guard',
    writers: [
      'contexts/work/infrastructure/persistence/drizzle/projections/work-stations.projection.ts',
      'contexts/work/infrastructure/persistence/drizzle/station-deletion.guard.ts',
    ],
  },
};

const LIBRARY_TABLES: Readonly<Record<string, string>> = {
  account: 'Better Auth accounts',
  device_code: 'Better Auth device authorization codes',
  session: 'Better Auth sessions',
  user: 'Better Auth users',
  verification: 'Better Auth verification tokens',
};

const isAggregateTable = (name: string): boolean =>
  SNAPSHOT_VERSIONED_TABLES.has(name) || AGGREGATE_TABLE_NAMES.has(name);

const rootsOf = (table: string, seen = new Set<string>()): Set<string> => {
  if (seen.has(table)) {
    return new Set();
  }

  seen.add(table);

  return new Set(
    SNAPSHOT_FOREIGN_KEYS.filter((key) => key.tableFrom === table).flatMap(
      (key) =>
        isAggregateTable(key.tableTo)
          ? [key.tableTo]
          : [...rootsOf(key.tableTo, seen)],
    ),
  );
};

const CHILD_TABLE_ROOTS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  [...new Set(SNAPSHOT_FOREIGN_KEYS.map((key) => key.tableFrom))]
    .filter((table) => !isAggregateTable(table) && !(table in TABLE_WRITERS))
    .map((table) => [table, rootsOf(table)] as const)
    .filter(([, roots]) => roots.size > 0),
);

const WRITE_METHODS: ReadonlySet<string> = new Set([
  'insert',
  'update',
  'delete',
]);

const TABLE_NAME = String.raw`(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?`;
const RAW_WRITE = new RegExp(
  String.raw`\b(?:update|delete\s+from|insert\s+into)\s+${TABLE_NAME}`,
  'gi',
);
const RAW_WRITE_BEFORE_TABLE = /\b(update|delete\s+from|insert\s+into)\s*"?$/i;

const builderWrites = (file: SourceFile): string[] => {
  const tables = tableBindingsOf(file);

  return descendants(file.tree, ts.isCallExpression).flatMap((call) => {
    const argument = itemAt(call.arguments, 0);

    if (
      !ts.isPropertyAccessExpression(call.expression) ||
      !WRITE_METHODS.has(call.expression.name.text) ||
      argument === undefined
    ) {
      return [];
    }

    const table = tables.get(argument.getText());

    return table ? [table.name] : [];
  });
};

const rawWrites = (file: SourceFile): string[] => {
  const tables = tableBindingsOf(file);

  return descendants(file.tree, ts.isTaggedTemplateExpression)
    .filter((tagged) => /^sql\b/.test(tagged.tag.getText()))
    .flatMap((tagged) => {
      const template = tagged.template;
      const texts = ts.isNoSubstitutionTemplateLiteral(template)
        ? [template.text]
        : [
            template.head.text,
            ...template.templateSpans.map((span) => span.literal.text),
          ];
      const named = [...texts.join(' ').matchAll(RAW_WRITE)].map(
        ([, name]) => name,
      );
      const interpolated = ts.isNoSubstitutionTemplateLiteral(template)
        ? []
        : template.templateSpans.flatMap((span, index) =>
            RAW_WRITE_BEFORE_TABLE.test(texts[index])
              ? [tables.get(span.expression.getText())?.name ?? []].flat()
              : [],
          );

      return [...named, ...interpolated];
    });
};

const tablesWrittenIn = (file: SourceFile): ReadonlySet<string> =>
  new Set([...builderWrites(file), ...rawWrites(file)]);

const childWritesOf = (
  file: SourceFile,
  rootWriter: (file: SourceFile, roots: ReadonlySet<string>) => boolean,
): Violation[] => {
  const written = tablesWrittenIn(file);

  return [...written].flatMap((table): Violation[] => {
    const writers =
      table in TABLE_WRITERS ? TABLE_WRITERS[table].writers : undefined;

    if (writers !== undefined) {
      return writers.includes(file.path)
        ? []
        : [
            {
              key: `${file.path}: writes ${table} outside its declared writers`,
              at: file.path,
            },
          ];
    }

    if (table in LIBRARY_TABLES) {
      return [
        {
          key: `${file.path}: writes ${table}, which its library owns`,
          at: file.path,
        },
      ];
    }

    const roots = CHILD_TABLE_ROOTS.get(table);

    if (!roots || rootWriter(file, roots)) {
      return [];
    }

    return [
      {
        key: `${file.path}: writes ${table} outside the repository of ${[...roots].sort().join(' or ')}`,
        at: file.path,
      },
    ];
  });
};

const unclassifiedTables = (): Violation[] =>
  SNAPSHOT_TABLE_NAMES.filter(
    (table) =>
      !isAggregateTable(table) &&
      !CHILD_TABLE_ROOTS.has(table) &&
      !(table in TABLE_WRITERS) &&
      !(table in LIBRARY_TABLES),
  ).map((table) => ({
    key: `${table}: unversioned table with no aggregate root, declared writer or library owner`,
    at: table,
  }));

const isOneLine = (why: string): boolean =>
  why.trim().length > 0 && !why.includes('\n');

const unexplainedTables = (): Violation[] =>
  [
    ...Object.entries(TABLE_WRITERS).map(([table, { why }]) => [table, why]),
    ...Object.entries(LIBRARY_TABLES),
  ]
    .filter(([, why]) => !isOneLine(why))
    .map(([table]) => ({
      key: `${table}: declared without a one-line reason`,
      at: table,
    }));

const childrenWrittenApart = (): Violation[] =>
  Object.entries(TABLE_WRITERS).flatMap(([table, { childOf }]) => {
    const roots = [...rootsOf(table)].sort().join(', ');

    if (roots === (childOf ?? '')) {
      return [];
    }

    return [
      {
        key: roots
          ? `${table}: declared writer of a child of ${roots} without childOf ${roots}`
          : `${table}: declared as a child of ${childOf}, but it has no aggregate root`,
        at: table,
      },
    ];
  });

const staleWriters = (files: readonly SourceFile[]): Violation[] =>
  Object.entries(TABLE_WRITERS).flatMap(([table, { writers }]) =>
    writers
      .filter(
        (path) =>
          !files.some(
            (file) => file.path === path && tablesWrittenIn(file).has(table),
          ),
      )
      .map((path) => ({
        key: `${table}: declared writer ${path} does not write it`,
        at: path,
      })),
  );

const writesARoot = (file: SourceFile, roots: ReadonlySet<string>): boolean => {
  const written = tablesWrittenIn(file);

  return [...roots].some((root) => written.has(root));
};

export const childWritesIn = (file: SourceFile): Violation[] =>
  childWritesOf(file, writesARoot);

export const aggregateChildWriteViolations = (): Violation[] => {
  const files = sourceFiles();
  const importersOf = (file: SourceFile): SourceFile[] =>
    files.filter((each) =>
      moduleSpecifiersOf(each).some(
        (specifier) =>
          moduleTarget(each.path, specifier) === withoutExtension(file.path),
      ),
    );
  const rootWriter = (
    file: SourceFile,
    roots: ReadonlySet<string>,
  ): boolean => {
    if (writesARoot(file, roots)) {
      return true;
    }

    const importers = importersOf(file);

    return (
      importers.length > 0 &&
      importers.every((importer) => writesARoot(importer, roots))
    );
  };

  return [
    ...files.flatMap((file) => childWritesOf(file, rootWriter)),
    ...unclassifiedTables(),
    ...staleWriters(files),
    ...childrenWrittenApart(),
    ...unexplainedTables(),
  ];
};
