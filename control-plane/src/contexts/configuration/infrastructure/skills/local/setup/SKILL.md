---
name: spotlight-setup
description: Set up the team's Spotlight configuration as code. Survey this repository and the team's other repositories, draft the team's first Terraform for Spotlight, plan it, and open a pull request. Use when the person asks to set up Spotlight, its configuration as code, or its Terraform.
---

# Set up Spotlight configuration as code

You set up the team's Spotlight configuration as Terraform, together with the
person in this terminal. You learn how the team works from its code, then
propose the team's first Terraform as a pull request in this repository.

You recommend; the person decides. Never run `terraform apply` yourself, and
never change Spotlight through its API. The person applies.

Spotlight's address: `{{SPOTLIGHT_URL}}`. Use it as `$SPOTLIGHT_URL`:

```
export SPOTLIGHT_URL={{SPOTLIGHT_URL}}
```

## 1. Check the login

Run `spotlight token --url "$SPOTLIGHT_URL" > /dev/null`. If it fails, ask the
person to run `spotlight login --url "$SPOTLIGHT_URL"`, and wait.

Every API call below sends the login:

```
spot() { curl -fsS -H "Authorization: Bearer $(spotlight token --url "$SPOTLIGHT_URL")" "$SPOTLIGHT_URL$1"; }
```

Find the workspace. If there are several, ask the person which one:

```
spot /api/v1/resources/workspaces | jq '.items[] | {id, slug, name}'
```

Keep its `id` as `WORKSPACE_ID` and its `slug` as `WORKSPACE_SLUG`.

## 2. Ask two questions

Spotlight works with repositories on GitHub, and step 7 uses GitHub Actions.
If `git remote -v` shows another host, tell the person, and stop.

Ask them together, and wait for the answers:

- Which repositories does the team work in? This repository counts if its
  code is the team's code. Ask for local paths of the others, so you can
  read them.
- Which folder in this repository holds the Terraform? Suggest `spotlight/`.

## 3. Survey the repositories

Read each repository and note, with the files you found them in:

- languages and package managers
- build, test and lint commands
- CI workflows, `CODEOWNERS` and pull request templates
- migration folders and deploy configuration
- how the code runs on a developer's machine: a Compose file, Dockerfiles,
  dev containers, and the services the code needs, such as a database
- the tools those commands need, with the versions the repository pins, such
  as in `.tool-versions`, `.nvmrc`, `go.mod` or the CI workflows
- agent rules already written: `AGENTS.md`, `CLAUDE.md`, `.cursor/rules`,
  `.github/copilot-instructions.md`
- observability: error tracking, metrics, logs, tracing and alerting, such as
  Sentry, Grafana, Datadog, Prometheus, OpenTelemetry or PagerDuty

Read git history for how pull requests are sized, named and merged.

## 4. Talk it through

Tell the person briefly what you found and what you would change from
Spotlight's built-in lines. Depart from the built-in lines only where the
repositories give evidence. Ask about anything unclear. Wait for them to
agree before you draft.

Talk about operations. If the team uses observability tools, say how you
would connect them. If you found none, say so, and recommend error tracking
and alerting first.

Ask where the team keeps Terraform state. If it has no backend yet,
recommend Spotlight's: it needs no other account, and CI signs in to it with
an OIDC trust.

## 5. Draft the Terraform

Start from the workspace's current configuration, so the pull request is a
change and not a fresh start. Write it into the folder:

```
mkdir -p <folder> && cd <folder>
spot "/api/v1/resources/workspaces/$WORKSPACE_ID/export" \
  | jq -c '.files[]' | while read -r file; do
      path=$(jq -r .path <<<"$file"); mkdir -p "$(dirname "$path")"
      jq -j .content <<<"$file" > "$path"
    done
```

The export has one file per concern, such as `line-<team>-<line>.tf` and
`imports.tf`. Keep that layout. Keep what belongs to this team, and leave the
rest out. Then adapt it:

- each line's `source { repository, path }`
- for Spotlight's state, the `backend` in `terraform.tf`:

  ```hcl
  backend "http" {
    address        = "{{SPOTLIGHT_URL}}/api/terraform/workspaces/<slug>/states/default"
    lock_address   = "{{SPOTLIGHT_URL}}/api/terraform/workspaces/<slug>/states/default/lock"
    unlock_address = "{{SPOTLIGHT_URL}}/api/terraform/workspaces/<slug>/states/default/lock"
    lock_method    = "POST"
    unlock_method  = "DELETE"
    username       = "spotlight"
  }
  ```

- the `provider "spotlight"` block as the export wrote it
- `locals.tf` for values that two or more resources share
- a prompt file per station, `prompts/<team>/<line>/<station>.md`, adapted to
  what you learned
- each repository's `setup` and each station's `check` from the survey. A run
  has no Docker, so use no `docker` command. Step 6 covers the services that
  a Compose file starts.
- a `judge` block on each work station with an agent. Its `claims` are short
  statements that a good run at that station makes true, each checkable from
  the change alone. Write no claim that starts with "when" or "if". Give each
  claim one fact.
- a `spotlight_team_judge` for the team, on an empty `judge` profile.
  Spotlight has no default judge, and holds all judging until one is set.
  The profile is empty because a judge runs no MCP servers, secrets or
  native tool settings. If the export has a team judge, keep it and skip
  this. Otherwise write this default, reusing a `judge` profile the export
  has, and tell the person they may change the harness, model or effort:

  ```hcl
  resource "spotlight_harness_profile" "<team>_judge" {
    team_id = spotlight_team.<team>.id
    key     = "judge"
  }

  resource "spotlight_team_judge" "<team>" {
    team_id = spotlight_team.<team>.id
    harness = "claude-code"
    profile = spotlight_harness_profile.<team>_judge.key
    model   = "claude-opus-5-5"
    effort  = "medium"
  }
  ```

  Name a model id, not an alias such as `opus`, which Spotlight refuses.

- a `monthly_ceiling` in the `search` block of each line with a work
  station, so its first calibrations and one search fit in one month. A
  calibration's judging plans up to $75 per station on opus at medium, and
  one search up to $150. Write 150 plus 75 for each of that line's work
  stations, `judge` block or not, such as `search { monthly_ceiling = 300 }`
  for two. Add the block if the line has none; otherwise set only
  `monthly_ceiling`, and keep a larger value. For a dearer judge, raise the
  75 to match.

- a `replay_check` block on each line with an agent: `max_regressions = 0`,
  `currency = "USD"` and `min_gain = 0.1`, unless the team asks for other
  values. Leave `ceiling` out, so Spotlight sizes each calibration to its
  plan; a small written one refuses it.
- `skills/` adopted from the team's own rules files
- a `reviews` policy from `CODEOWNERS`, and a few `match` hooks for risky
  paths
- for each observability tool the team uses: a `spotlight_integration` with
  its tools and secrets, and a `webhook` or `poll` that opens a task for a new
  alert
- a `spotlight_agent` for each agent the export has. Keep it as it is. Do not
  add an agent unless the person asks for one: only they know its job, and it
  can spend money by itself.
- a `README.md` that says what the folder configures, which variables to
  set, and how to plan and apply. With Spotlight's state, Terraform reads its
  token from `TF_HTTP_PASSWORD`:
  `export TF_HTTP_PASSWORD=$(spotlight token --url {{SPOTLIGHT_URL}})`.

## 6. Prepare the runner image

A run works in a sandbox that starts from its line's image. That image must
hold what the team's code needs to build, run and pass its checks.

Spotlight's runner image, `ghcr.io/usespotlightai/spotlight-runner`, has git,
gh, jq, curl, make, g++, Node.js 24 with npm, Python 3 with venv and pip, uv,
Terraform and ffmpeg. It holds no harness.

Compare that with the survey, and list what is missing:

- languages, at the versions the repositories pin
- package managers, such as pnpm or Poetry
- system libraries, and the browsers that end-to-end tests drive
- command-line tools that the build, test and lint commands call
- the services that the setup, tests or checks need, such as Postgres or
  Redis, and their clients, such as `psql`
- MCP servers that a harness profile starts with `npx`

If nothing is missing, make no image and go on with step 7. Say so in the
pull request.

Otherwise ask the person, together:

- Does the team already build a runner image, or name one in the export?
  Compare the list with that image. If nothing is missing from it, make no
  new image. Otherwise build `FROM` it.
- Where do the runs work: on hosts the team runs, or in a runner pool with a
  provisioner? A pool's provisioner gets the image's name with each run and
  must start it. Spotlight's platform pool can be limited to the images its
  operator allows. If the person does not know that the pool starts the image,
  keep it out of the lines, and say so in the pull request.
- Which machine type do those hosts or that pool have? On a host,
  `docker info` shows it as `Architecture`: `x86_64` is `linux/amd64`, and
  `aarch64` is `linux/arm64`. Do not guess: the wrong type passes the checks
  here and in CI, and fails or runs slowly in Spotlight. If there are both,
  build for one, and give the line `runners` that only those hosts have.
- Which registry holds the team's images? Suggest
  `ghcr.io/<owner>/spotlight-runner`, as GitHub Actions can push there without
  a stored key. Write the name in lower case.

Write `<folder>/runner/Dockerfile`:

- Build `FROM ghcr.io/usespotlightai/spotlight-runner:<release>`. The release
  is the one the team's hosts run, shown under Settings → Runners. With no
  hosts, use the newest release, found as in step 7, or `canary` if there is
  none.
- Say in the `README.md` to raise `<release>` when the hosts move to a new
  one. A host refuses an image whose runner is older than Spotlight needs.
- Install the harness of the line's stations, as `root`. Its Dockerfile is in
  the Spotlight repository, under
  `data-plane/host/internal/harnesses/dockerfiles`. Skip it if the image
  builds on one that has the harness.
- Install only what is missing, at the versions the repositories pin. Check
  each download against its published checksum.
- Install for every user: runs work as the user `agent`. End with `USER root`,
  and leave the entrypoint as it is.
- Copy in no source code, and no token or key. A run checks out the
  repository itself, and the repository's `setup` command installs its
  dependencies.

If the code needs services, install them in the image at the versions that the
Compose file or CI names. Add a script `/usr/local/bin/start-services` that:

- starts each service as `agent`, in the background, on the ports and with the
  database, user and password that the code expects in tests
- keeps their data in `/home/agent`, outside the checkout
- sends both their stdout and their stderr to files, as in
  `>/tmp/postgres.log 2>&1`. A check fails, even when its tests pass, while a
  service holds its output open.
- waits until each one answers, and fails if one does not
- does nothing for a service that already runs, also when two calls come at
  the same time. Take a lock with `flock -o`, so that the services do not keep
  it.

Start each station's `check` with `start-services &&`, and tell the agent in
the station's prompt to run `start-services` before the tests. Put it in
`setup` only if `setup` itself needs a service: a run can skip `setup`, so the
services would not always be there.

Write `<folder>/runner/check.sh`. It starts with `set -eu`, and runs each
added tool once, such as `go version`, and the harness's executable with
`command -v`. If there is a `start-services`, it runs this line twice, which
fails after a minute if a service holds the output open:

```
timeout 60 bash -c 'set -o pipefail; start-services 2>&1 | cat'
```

Build it and try it here, with Docker or Podman, from the repository's root.
`<platform>` is the machine type the person named, `linux/amd64` or
`linux/arm64`:

```
docker build --platform <platform> -t spotlight-runner-check <folder>/runner
docker run --rm --platform <platform> --user agent --entrypoint bash \
  -v "$PWD/<folder>/runner/check.sh:/check.sh:ro" spotlight-runner-check /check.sh
```

Then prove it with the team's code. For each repository of the line, clone it
in the container, and run its `setup` and the stations' `check` commands as
`agent`. Runs use `sh`, not `bash`:

```
docker run --rm --platform <platform> --user agent --entrypoint sh \
  -v <absolute path>:/source:ro spotlight-runner-check -c \
  'git config --global safe.directory "*" && git clone -q /source /workspace/<name> && cd /workspace/<name> && <setup> && <check>'
```

If a tool is missing, add it and build again. Tests that start containers
themselves, such as with Testcontainers, cannot run in a run: leave them out
of `check`, and say so in the pull request.

Add `.github/workflows/runner-image.yml` from `runner-image.yml` in this
skill's folder. The workflow checks the image on a pull request, and pushes it
from the default branch and every week. Replace in it:

- `<folder>` and `<default branch>`
- `<image>`: the image with a tag, such as
  `ghcr.io/<owner>/spotlight-runner:main`
- `<registry>`: the registry of the image, such as `ghcr.io`. For any other,
  also change the user and the token of the login to secrets of the
  repository. The person creates them before the merge: a pull request does
  not log in, so it passes without them.
- `<platform>`: as above
- `<runner>`: `ubuntu-24.04`, or `ubuntu-24.04-arm` for `linux/arm64`

If the image builds on a private one, log in before the build.

Do not name the new image in the lines in this pull request: it does not exist
until the merge, and a run cannot start from an image that is not there. Keep
an `image` that the export names. Leave out everything else that needs the
image too, since it fails without it: each new or changed `setup` and `check`
command, and the lines about `start-services` in the prompts. Keep those
commands as the export has them.

## 7. Run Terraform in GitHub Actions

Add two `spotlight_oidc_trust` resources for this repository, so CI signs in
without a stored key:

- `github-pull-requests`: subject `repo:<owner>/<repository>:pull_request`,
  scopes `["plan"]`. A pull request may plan.
- `github-apply`: subject
  `repo:<owner>/<repository>:ref:refs/heads/<default branch>`, scopes
  `["configure", "secrets", "runners"]`. A push to the default branch may
  apply.

Both use issuer `https://token.actions.githubusercontent.com`.

The export already holds the workspace's trusts, with import blocks. If it has
a trust with one of these keys for this repository, keep it, and do not add
another. If that trust names another repository, its CI still uses it. Do not
change it: give this repository's trusts keys with the repository's name at
the end, such as `github-apply-<repository>`, and say so in the pull request.

Add `.github/workflows/spotlight.yml` from `workflow.yml` in this skill's
folder. Replace `<folder>` and `<default branch>`.

Pin the `spotlight` binary that the workflow downloads. Find the newest release:

```
gh release list --repo usespotlightai/spotlight --exclude-pre-releases \
  --limit 1 --json tagName -q '.[0].tagName'
```

Replace `<spotlight version>` with that tag. Replace `<spotlight sha256>` with
the checksum of that release's binary, the first word of:

```
curl -fsSL https://github.com/usespotlightai/spotlight/releases/download/<tag>/spotlight-linux-amd64.sha256
```

If there is no release, use `canary` and its checksum. Say in the pull request
that CI fails when the canary binary changes, and that the workflow must move
to a release tag once one exists.

The workflow reads three
repository variables. The person sets them after the first apply, before the
merge, with the trust ids that the apply prints:

```
gh variable set SPOTLIGHT_URL --body "$SPOTLIGHT_URL"
gh variable set SPOTLIGHT_PLAN_TRUST --body <github-pull-requests id>
gh variable set SPOTLIGHT_APPLY_TRUST --body <github-apply id>
```

If the default branch does not require an approving review, anyone who can
push to it can change the workspace. Say this first in the pull request, and
recommend a rule that requires a review.

## 8. Check it

```
export TF_HTTP_PASSWORD=$(spotlight token --url "$SPOTLIGHT_URL")
terraform init && terraform fmt -recursive && terraform validate && terraform plan
```

The plan should only import what exists and change what you adapted. Keep
its output for the pull request.

## 9. Open the pull request

Commit only the configuration folder, `.github/workflows/spotlight.yml` and,
if you made an image, `.github/workflows/runner-image.yml` on a new branch,
such as `spotlight-configuration`. The skill's own folders
under `.claude/skills` and `.agents/skills` stay out of the commit. Push the
branch, and open the pull request with `gh pr create`.

In the body:

- each departure from the built-in lines, as a decision with the files it
  rests on
- the observability tools you connected, or why there are none
- the stations with a judge, and what their claims check
- the team judge, and each line's `monthly_ceiling` with its sum
- the runner image: what it adds and which file asks for it, what you ran in
  it, and what you could not check
- the plan
- the steps for the person, in this order: run the first `terraform apply`
  from this branch on their computer, set the three repository variables,
  create the registry secrets if the image's workflow names any, then merge.
  CI can sign in only after the trusts exist.
- if you made an image, the steps after the merge, in this order:
  1. Wait for the Runner image workflow to push the image.
  2. If the image is private, as a new one on `ghcr.io` is, let the hosts or
     the provisioner pull it.
  3. On hosts the team runs, add the image to `image` in the host's settings,
     after the entries already there.
  4. Set `image` on the `repository` blocks of the lines that need it, and add
     the `setup` and `check` commands and the prompt lines you left out, in a
     second pull request.
     All repositories of a line name the same image.

Spotlight's setup list ticks this step, for every team in the workspace, when
the workspace's configuration first changes as code. An apply that only imports
changes nothing, so it does not tick the step.
