#!/bin/sh
set -eu

if [ ! -f package-lock.json ]; then
  echo "sync-node-modules: no package-lock.json in $(pwd); check that the package is mounted there" >&2
  exit 1
fi

stamp=node_modules/.spotlight-lockfile.sha256
want=$(sha256sum package-lock.json | cut -d' ' -f1)
have=$(cat "$stamp" 2>/dev/null || true)

if [ "$have" != "$want" ]; then
  echo "sync-node-modules: package-lock.json changed since node_modules was installed; running npm ci" >&2
  npm ci
  echo "$want" > "$stamp"
fi

exec "$@"
