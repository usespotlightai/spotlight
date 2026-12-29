# control-plane

NestJS API on Postgres (Drizzle), served under `/api`. Setup and configuration:
[root README](../README.md).

`src/` is layered: `domain`, `application`, `infrastructure`, `presentation`.

Dependencies live in a container volume, so run everything inside the service:

```bash
docker compose exec -T control-plane npm install <package>
docker compose exec -T control-plane npm test            # unit tests and oracles
docker compose -f compose.yml -f compose.test.yml up -d   # adds the e2e database
docker compose exec -T control-plane npm run test:e2e
docker compose -f compose.yml -f compose.test.yml --profile pgbouncer up -d   # adds PgBouncer in front of it
docker compose exec -T -e SPOTLIGHT_E2E_POOLER_URL=postgres://postgres:postgres@pgbouncer:6432/postgres control-plane npm run test:e2e   # e2e through PgBouncer, as CI runs it
docker compose exec -T control-plane npm run check       # oxfmt and type-aware oxlint
docker compose exec -T control-plane npm run openapi:generate   # writes openapi.json (web) and openapi.<audience>.json per audience
```

CI deals the database tests out to its machines by the seconds in `test/support/e2e-seconds.json`. A new file
runs without an entry there and counts as a quick one, so a slow one makes its machine longer by half its time. When one machine
takes much longer than the others, copy the times of the files over 20 seconds there from the logs of a CI run on `develop`.

## Oracles

`test/seams/*.oracle.test.mts` states rules of the product with [`@tanstack/oracles`](https://www.npmjs.com/package/@tanstack/oracles)
and checks each on many histories: the same steps in other orders, repeated or arriving late, or many inputs and states.
`npm run test:oracles` with part of a file name runs those that match. `npm run test:oracles:all` runs them all, in four parts one after the other: the results of all at once do not fit into the memory of one process.

- **When to write one:** for a rule that must hold in whatever order or however often things happen, or for every combination of
  inputs. A plain spec beside the code is enough for a few examples.
- **The model is independent.** It works out the right answer from the product's rules and never calls the code it checks.
- **When one fails, don't weaken it.** Check its law against the product's rules first: either the code is wrong, or the law
  was.
- **Say what is left out.** `law.limits` names what the histories don't try, and `calibrations` show that a wrong answer is
  caught.

Some oracles run against a real database, such as those in `test/*-races.e2e-spec.mts`, and run with `npm run test:e2e`. They use
`judgedBy` (`test/support/laws.mts`): it runs each history once and judges what it came to by several laws. The database decides
who comes first, so their histories come from new seeds on each run.

## Semi-live check of the improvement loop (before a release, by hand)

`npm run test:semi-live` runs the product's real judge and search agent on stored runs and patterns of the dev stack
(`test/semi-live/`). It needs the dev stack's database (opened read-only), the Claude Code token its runners use, Go and a
Claude Code binary on this machine, so it runs outside the container and never in CI. It stops at a hard cost cap ($5 by
default) and writes a JSON report.

```bash
SPOTLIGHT_SEMI_LIVE_ENV_FILE=../.env \
SPOTLIGHT_SEMI_LIVE_REPOSITORY=<a clone of the team's repository> \
npm run test:semi-live
```

The stored runs and patterns are frozen by id in `test/semi-live/fixture.json`; the suite's header lists its other
settings, and how to freeze them again.
