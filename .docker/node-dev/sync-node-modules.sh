#!/bin/sh
# Dev only. In compose, node_modules is a named volume. Docker fills a named
# volume from the image only while it is empty, so after a rebuild the volume
# keeps the packages it had and new dependencies never reach the container.
# Reinstall whenever the bind-mounted package-lock.json differs from the one
# the volume was last installed from, then run the container's command.
set -eu

stamp=node_modules/.spotlight-lockfile.sha256
want=$(sha256sum package-lock.json | cut -d' ' -f1)
have=$(cat "$stamp" 2>/dev/null || true)

if [ "$have" != "$want" ]; then
  echo "sync-node-modules: package-lock.json changed since node_modules was installed; running npm ci" >&2
  npm ci
  echo "$want" > "$stamp"
fi

exec "$@"
