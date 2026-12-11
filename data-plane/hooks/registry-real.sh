#!/usr/bin/env bash
# Runs the registry working copy hook against a real registry, with this host's Docker and oras. It starts a
# registry in a container on 127.0.0.1:${PORT}, and gives the hook a home of its own.
#   registry-real.sh
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
hook=${here}/registry
PORT=${PORT:-5055}
STORE=hooktest
REGISTRY=registry-hook-test-registry
IMAGE=alpine:3.21
W=$(mktemp -d "${TMPDIR:-/tmp}/registry-hook.XXXXXX")

say() { echo "$*"; }
fail() {
	say "FAIL: $*"
	docker logs "${REGISTRY}" 2>&1 | tail -20
	exit 1
}

for tool in docker oras jq; do
	command -v "${tool}" >/dev/null || fail "${tool} is not on PATH"
done

cleanup() {
	docker rm -f "${REGISTRY}" registry-hook-test-user >/dev/null 2>&1
	docker volume ls -q --filter name=spotlight-registry-hook- | xargs docker volume rm -f >/dev/null 2>&1
	rm -rf "${W}"
}
trap cleanup EXIT

mkdir -p "${W}/home/.spotlight/working-copy-stores" "${W}/home/.docker" "${W}/bin" || fail "mkdir ${W}"
context=$(docker context show 2>/dev/null)
if [[ -n ${context} && ${context} != default ]]; then
	ln -s "${HOME}/.docker/contexts" "${W}/home/.docker/contexts"
	printf '{"currentContext":"%s"}\n' "${context}" >"${W}/home/.docker/config.json"
fi
for tool in docker oras jq; do
	ln -s "$(command -v "${tool}")" "${W}/bin/${tool}"
done

docker pull -q registry:3 >/dev/null || fail "pull registry:3"
docker run -d --name "${REGISTRY}" -p "127.0.0.1:${PORT}:5000" -e REGISTRY_STORAGE_DELETE_ENABLED=true \
	registry:3 >/dev/null || fail "start the registry"
for _ in $(seq 100); do
	curl -fsS "http://127.0.0.1:${PORT}/v2/" >/dev/null 2>&1 && break
	sleep 0.2
done
curl -fsS "http://127.0.0.1:${PORT}/v2/" >/dev/null || fail "the registry did not start"
docker pull -q "${IMAGE}" >/dev/null || fail "pull ${IMAGE}"

cat >"${W}/home/.spotlight/working-copy-stores/${STORE}.env" <<EOF
REGISTRY_HOOK_REPOSITORY=127.0.0.1:${PORT}/working-copies
REGISTRY_HOOK_PLAIN_HTTP=1
REGISTRY_HOOK_TMP=${W}
REGISTRY_HOOK_WAIT=4
EOF
cat >"${W}/home/.spotlight/working-copy-stores/nowhere.env" <<EOF
REGISTRY_HOOK_REPOSITORY=127.0.0.1:1/working-copies
REGISTRY_HOOK_PLAIN_HTTP=1
EOF

answer=
hook() {
	answer=$(printf '%s' "$2" | env -i "PATH=${W}/bin:/usr/bin:/bin" "HOME=${W}/home" LANG=C.UTF-8 "${hook}" "$1")
}
expect() {
	local event=$1 request=$2 want=$3
	hook "${event}" "${request}" || fail "${event} ${request}: ${answer}"
	[[ ${answer} == "${want}" ]] || fail "${event} ${request}: answered ${answer}, want ${want}"
}
in_volume() {
	docker run --rm --network none -v "$1":/workspace "${IMAGE}" sh -c "$2"
}
gone() {
	! docker volume inspect "$1" >/dev/null 2>&1
}
volume() { printf 'spotlight-registry-hook-%s' "$1"; }
request() {
	jq -cn --arg store "${1}" --arg name "${2:-}" --arg base "${3:-}" --arg from "${4:-}" --arg snapshot "${5:-}" \
		'{version: 1, store: $store} + ([{name: $name}, {base: $base}, {from: $from}, {snapshot: $snapshot}]
		| map(to_entries[0] | select(.value != "") | {(.key): .value}) | add // {})'
}
opened() { printf '{"volume":"%s","restored":%s}' "$(volume "$1")" "$2"; }

expect check "$(request "${STORE}")" '{}'
say "check: the hook reaches an empty repository"

maker=$(volume base_maker)
expect open "$(request "${STORE}" "registry-hook-base_maker")" "$(opened base_maker false)"
in_volume "${maker}" 'echo base >/workspace/from-base && mkdir -p /workspace/node_modules/a &&
	echo dep >/workspace/node_modules/a/index.js && chown -R 1000:1000 /workspace/node_modules &&
	ln -s from-base /workspace/link && chmod 750 /workspace/node_modules/a' || fail "write to the base volume"
expect snapshot "$(request "${STORE}" "registry-hook-base_maker" "" "" base-v1)" '{}'
expect close "$(request "${STORE}" "registry-hook-base_maker")" '{}'
gone "${maker}" || fail "close left the volume ${maker}"
say "base: a snapshot of a volume made the base, and close removed the volume"

expect open "$(request "${STORE}" "registry-hook-runner_1" base-v1)" "$(opened runner_1 false)"
in_volume "$(volume runner_1)" '
	grep -qx base /workspace/from-base &&
	[ "$(stat -c %u:%g /workspace/node_modules/a/index.js)" = 1000:1000 ] &&
	[ "$(stat -c %a /workspace/node_modules/a)" = 750 ] &&
	[ "$(readlink /workspace/link)" = from-base ] &&
	echo run1 >/workspace/work' || fail "runner_1 did not open from the base with its owners, modes and links"
expect snapshot "$(request "${STORE}" "registry-hook-runner_1" "" "" spotlight-archive_1)" '{}'
hook snapshot "$(request "${STORE}" "registry-hook-runner_1" "" "" spotlight-archive_1)" &&
	fail "a second snapshot with the same name was taken"
[[ ${answer} == *"already holds the snapshot spotlight-archive_1"* ]] || fail "a second snapshot said ${answer}"
expect close "$(request "${STORE}" "registry-hook-runner_1")" '{}'
say "run 1: opened from the base with owners, modes and links kept, wrote, snapshotted, closed"

expect open "$(request "${STORE}" "registry-hook-runner_2" base-v1 spotlight-archive_1)" "$(opened runner_2 true)"
in_volume "$(volume runner_2)" 'grep -qx run1 /workspace/work && grep -qx base /workspace/from-base' ||
	fail "runner_2 did not open from the snapshot"
expect close "$(request "${STORE}" "registry-hook-runner_2")" '{}'
say "run 2: restored the snapshot of run 1"

expect open "$(request "${STORE}" "registry-hook-runner_3" base-v1 spotlight-archive_9)" "$(opened runner_3 false)"
in_volume "$(volume runner_3)" 'grep -qx base /workspace/from-base && [ ! -e /workspace/work ]' ||
	fail "runner_3 did not open from the base"
say "run 3: a snapshot the repository does not hold opens the base"

docker run -d --name registry-hook-test-user --network none -v "$(volume runner_3)":/workspace \
	"${IMAGE}" sleep 600 >/dev/null || fail "start a container on runner_3's volume"
hook open "$(request "${STORE}" "registry-hook-runner_3")" && fail "opened a volume a container still uses"
say "in use: open refuses a volume a container still uses (${answer})"
docker rm -f registry-hook-test-user >/dev/null
expect close "$(request "${STORE}" "registry-hook-runner_3")" '{}'
expect close "$(request "${STORE}" "registry-hook-runner_3")" '{}'
say "close: a volume that is gone is closed already"

expect open "$(request "${STORE}" "registry-hook-runner_4")" "$(opened runner_4 false)"
in_volume "$(volume runner_4)" '[ -z "$(ls -A /workspace)" ]' || fail "runner_4 did not open empty"
expect close "$(request "${STORE}" "registry-hook-runner_4")" '{}'
say "empty: no base and no snapshot opens an empty volume"

hook open "$(request "${STORE}" "registry-hook-runner_5" base-v9)" && fail "opened from a base the repository does not hold"
[[ ${answer} == *"holds no snapshot base-v9"* ]] || fail "a missing base said ${answer}"
gone "$(volume runner_5)" || fail "a missing base left a volume"
say "missing base: open refuses it (${answer})"

for twin in a b; do
	expect open "$(request "${STORE}" "registry-hook-twin_${twin}" base-v1)" "$(opened "twin_${twin}" false)"
done
expect snapshot "$(request "${STORE}" "registry-hook-twin_a" "" "" spotlight-archive_a)" '{}' &
expect snapshot "$(request "${STORE}" "registry-hook-twin_b" "" "" spotlight-archive_b)" '{}'
wait $! || fail "the snapshot of twin_a failed"
expect remove "$(request "${STORE}" "" "" "" spotlight-archive_a)" '{}'
expect open "$(request "${STORE}" "registry-hook-twin_c" base-v1 spotlight-archive_b)" "$(opened twin_c true)"
for twin in a b c; do
	expect close "$(request "${STORE}" "registry-hook-twin_${twin}")" '{}'
done
say "twins: removing one of two snapshots with the same files keeps the other"

expect open "$(request "${STORE}" "registry-hook-big" base-v1)" "$(opened big false)"
in_volume "$(volume big)" 'head -c 400000000 /dev/urandom >/workspace/big' || fail "write a big file"
request "${STORE}" "registry-hook-big" "" "" spotlight-archive_big |
	env -i "PATH=${W}/bin:/usr/bin:/bin" "HOME=${W}/home" LANG=C.UTF-8 "${hook}" snapshot >"${W}/stopped.out" 2>&1 &
snapshotting=$!
sleep 2
kill -TERM "${snapshotting}"
wait "${snapshotting}"
[[ $? == 143 ]] || fail "a stopped snapshot did not exit with 143"
sleep 1
helpers=$(docker ps -aq --filter name=spotlight-registry-hook- | wc -l | tr -d ' ')
[[ ${helpers} == 0 ]] || fail "a stopped snapshot left ${helpers} helper containers: $(docker ps -a --filter name=spotlight-registry-hook- --format '{{.Names}} {{.Status}} {{.Command}}') $(cat "${W}/stopped.out")"
left=$(find "${W}" -maxdepth 1 -name 'spotlight-registry-hook.*' | wc -l | tr -d ' ')
[[ ${left} == 0 ]] || fail "a stopped snapshot left ${left} directories in ${W}"
expect close "$(request "${STORE}" "registry-hook-big")" '{}'
say "stopped: a snapshot the host stops leaves no helper container and no files"

expect remove "$(request "${STORE}" "" "" "" spotlight-archive_1)" '{}'
expect remove "$(request "${STORE}" "" "" "" spotlight-archive_1)" '{}'
expect open "$(request "${STORE}" "registry-hook-runner_6" "" spotlight-archive_1)" "$(opened runner_6 false)"
expect close "$(request "${STORE}" "registry-hook-runner_6")" '{}'
say "remove: the snapshot is gone, so it no longer restores"

hook check "$(request nowhere)" && fail "check passed for a registry that does not answer"
[[ ${answer} == *"does not answer"* ]] || fail "an unreachable registry said ${answer}"
say "check: a registry that does not answer fails (${answer})"

hook check "$(request nostore)" && fail "check passed for a store this host keeps no settings for"
say "check: a store with no settings fails (${answer})"

tags=$(oras repo tags --plain-http "127.0.0.1:${PORT}/working-copies" | sort | tr '\n' ' ')
[[ ${tags} == "base-v1 spotlight-archive_b " ]] || fail "the repository holds ${tags}, not base-v1 and spotlight-archive_b"
left=$(find "${W}" -maxdepth 1 -name 'spotlight-registry-hook.*' | wc -l | tr -d ' ')
[[ ${left} == 0 ]] || fail "the hook left ${left} directories in ${W}"
say "RESULT pass"
