#!/usr/bin/env bash
# Runs the pando working copy hook against a real pando volume plugin, on this host's systemd and
# Docker, with MinIO as the store. It installs pando, so it refuses a host where pando is installed.
#   sudo PANDO=<pando binary> PANDO_SOURCE=<pando checkout> MINIO=<minio binary> HOOK_USER=<user in group docker> \
#     pando-real.sh
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
hook=${here}/pando
PANDO=$(readlink -f "${PANDO:?set PANDO to the pando binary}")
source=$(readlink -f "${PANDO_SOURCE:?set PANDO_SOURCE to a pando checkout}")
user=${HOOK_USER:?set HOOK_USER to a user in the group docker}
minio=$(readlink -f "${MINIO:?set MINIO to the minio binary}")
W=/var/tmp/pando-hook
STORE=hooktest
CTR=pando-hook-ctr
IMAGE=alpine:3.21

say() { echo "$*"; }
fail() {
	say "FAIL: $*"
	journalctl -u "pando-serve@${STORE}" -u pando-volume.service --no-pager -o cat | tail -40
	exit 1
}

[[ $(id -u) == 0 ]] || fail "run as root"
[[ -d /run/systemd/system ]] || fail "systemd is not running"
for p in /usr/local/bin/pando /usr/local/lib/pando /etc/pando; do
	[[ ! -e ${p} ]] || fail "${p} exists: this test installs pando and needs a host without it"
done
id -nG "${user}" | grep -qw docker || fail "${user} is not in the group docker"

cleanup() {
	docker rm -f "${CTR}" >/dev/null 2>&1
	[[ -n ${minio_pid:-} ]] && kill "${minio_pid}" 2>/dev/null
	docker volume ls -q --filter driver=pando | xargs -r docker volume rm -f >/dev/null 2>&1
	systemctl stop pando-volume.service "pando-serve@${STORE}.service" 2>/dev/null
	grep -o " /var/lib/pando-volume/[^ ]*" /proc/self/mountinfo | sort -r | xargs -r -n1 umount -l 2>/dev/null
	rm -rf /usr/local/bin/pando /usr/local/lib/pando /etc/pando /var/cache/pando-serve /var/lib/pando-volume \
		/etc/systemd/system/pando-*.service /etc/systemd/system/pando-*.timer "${W}"
	systemctl daemon-reload
}
trap cleanup EXIT
rm -rf "${W}"
mkdir -p "${W}/certs" "${W}/minio" "${W}/rel" || fail "mkdir ${W}"

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 -subj /CN=localhost \
	-addext "subjectAltName=IP:127.0.0.1" -addext "basicConstraints=critical,CA:FALSE" \
	-keyout "${W}/certs/private.key" -out "${W}/certs/public.crt" 2>/dev/null || fail "certificate"
chmod 644 "${W}/certs/private.key"
secret=$(openssl rand -hex 16)
MINIO_ROOT_USER=pando-tests MINIO_ROOT_PASSWORD=${secret} "${minio}" server "${W}/minio" --certs-dir "${W}/certs" \
	--address 127.0.0.1:9100 --console-address 127.0.0.1:9101 >"${W}/minio.log" 2>&1 &
minio_pid=$!
made=
for _ in $(seq 150); do
	if curl -fsS -u "pando-tests:${secret}" --cacert "${W}/certs/public.crt" --aws-sigv4 "aws:amz:us-east-1:s3" \
		-X PUT https://127.0.0.1:9100/pando >/dev/null 2>&1; then
		made=1
		break
	fi
	sleep 0.2
done
[[ -n ${made} ]] || fail "MinIO made no bucket: $(tail -5 "${W}/minio.log")"

"${source}/packaging/package.sh" 0.0.0-hook.1 "$(uname -m)" "${PANDO}" "${W}/rel" >/dev/null || fail "package pando"
(cd "${W}/rel" && sha256sum -- *.tar.gz >SHA256SUMS) || fail "SHA256SUMS"
"${source}/packaging/install.sh" --from "${W}/rel" 0.0.0-hook.1 >/dev/null 2>&1 || fail "install.sh failed"
(
	umask 077
	cat >"/etc/pando/stores/${STORE}.env" <<EOF
PANDO_REMOTE=s3://
S3_BUCKET=pando
S3_ENDPOINT=https://127.0.0.1:9100
S3_REGION=us-east-1
S3_ACCESS_KEY_ID=pando-tests
S3_SECRET_ACCESS_KEY=${secret}
SSL_CERT_FILE=${W}/certs/public.crt
EOF
)
printf 'PANDO_VOLUME_ARGS="--frontend fuse"\n' >/etc/pando/volume.env
printf 'PANDO_HOOK_SIZE=256M\nPANDO_HOOK_WAIT=60\n' >/etc/pando/spotlight-hook.env
systemctl start "pando-serve@${STORE}.service" pando-volume.service || fail "the pando units did not start"
docker pull -q "${IMAGE}" >/dev/null || fail "pull ${IMAGE}"

answer=
hook() {
	answer=$(printf '%s' "$2" | sudo -u "${user}" env -i "PATH=/usr/local/bin:/usr/bin:/bin" \
		"HOME=$(getent passwd "${user}" | cut -d: -f6)" LANG=C.UTF-8 "${hook}" "$1")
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

expect check '{"version":1,"store":"hooktest"}' '{}'
say "check: the hook reaches the store"

expect open '{"version":1,"store":"hooktest","name":"base_maker"}' '{"volume":"spotlight-base_maker","restored":false}'
in_volume spotlight-base_maker 'echo base >/workspace/from-base && sync' || fail "write to the base volume"
expect snapshot '{"version":1,"store":"hooktest","name":"base_maker","snapshot":"base-v1"}' '{}'
expect close '{"version":1,"store":"hooktest","name":"base_maker"}' '{}'
gone spotlight-base_maker || fail "close left the volume spotlight-base_maker"
say "base: a checkpoint of a volume made the base, and close removed the volume"

expect open '{"version":1,"store":"hooktest","base":"base-v1","name":"runner_1"}' '{"volume":"spotlight-runner_1","restored":false}'
in_volume spotlight-runner_1 'grep -qx base /workspace/from-base && echo run1 >/workspace/work && sync' ||
	fail "runner_1 did not open from the base"
expect snapshot '{"version":1,"store":"hooktest","name":"runner_1","snapshot":"spotlight-archive_1"}' '{}'
hook snapshot '{"version":1,"store":"hooktest","name":"runner_1","snapshot":"spotlight-archive_1"}' &&
	fail "a second snapshot with the same name was taken"
[[ ${answer} == *"already holds the checkpoint spotlight-archive_1"* ]] || fail "a second snapshot said ${answer}"
expect close '{"version":1,"store":"hooktest","name":"runner_1"}' '{}'
gone spotlight-runner_1 || fail "close left the volume spotlight-runner_1"
say "run 1: opened from the base, wrote, snapshotted, closed"

expect open '{"version":1,"store":"hooktest","base":"base-v1","name":"runner_2","from":"spotlight-archive_1"}' \
	'{"volume":"spotlight-runner_2","restored":true}'
in_volume spotlight-runner_2 'grep -qx run1 /workspace/work && grep -qx base /workspace/from-base' ||
	fail "runner_2 did not open from the snapshot"
expect close '{"version":1,"store":"hooktest","name":"runner_2"}' '{}'
say "run 2: restored the snapshot of run 1"

expect open '{"version":1,"store":"hooktest","base":"base-v1","name":"runner_3","from":"spotlight-archive_9"}' \
	'{"volume":"spotlight-runner_3","restored":false}'
in_volume spotlight-runner_3 'grep -qx base /workspace/from-base && [ ! -e /workspace/work ]' ||
	fail "runner_3 did not open from the base"
say "run 3: a snapshot the store does not hold opens the base"

docker run -d --name "${CTR}" --network none -v spotlight-runner_3:/workspace "${IMAGE}" sleep 600 >/dev/null ||
	fail "start a container on spotlight-runner_3"
hook open '{"version":1,"store":"hooktest","name":"runner_3"}' && fail "opened a volume a container still uses"
say "in use: open refuses a volume a container still uses (${answer})"
docker rm -f "${CTR}" >/dev/null
expect close '{"version":1,"store":"hooktest","name":"runner_3"}' '{}'
expect close '{"version":1,"store":"hooktest","name":"runner_3"}' '{}'
say "close: a volume that is gone is closed already"

expect remove '{"version":1,"store":"hooktest","snapshot":"spotlight-archive_1"}' '{}'
expect remove '{"version":1,"store":"hooktest","snapshot":"spotlight-archive_1"}' '{}'
hook open '{"version":1,"store":"hooktest","name":"runner_4","from":"spotlight-archive_1"}' || fail "open runner_4: ${answer}"
[[ ${answer} == '{"volume":"spotlight-runner_4","restored":false}' ]] || fail "open runner_4 answered ${answer}"
expect close '{"version":1,"store":"hooktest","name":"runner_4"}' '{}'
say "remove: the checkpoint is gone, so it no longer restores"

hook check '{"version":1,"store":"nostore"}' && fail "check passed for a store this host does not keep"
say "check: a store with no pando-serve@ unit fails (${answer})"

left=$(sudo -u "${user}" pando --json volume checkpoints --store "${STORE}" 2>/dev/null | grep -c '"event":"checkpoint"' || true)
[[ ${left} == 1 ]] || fail "the store holds ${left} checkpoints, not only base-v1"
say "RESULT pass"
