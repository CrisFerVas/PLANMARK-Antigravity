#!/usr/bin/env bash
# Pone la última versión de PlanMark (nº 269). Si la nueva no arranca, vuelve sola a la que había. Los datos no se tocan.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
before=$(git rev-parse HEAD)
healthy() {
  for _ in $(seq 40); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q app)" 2>/dev/null)" = healthy ] && return 0
    sleep 3
  done
  return 1
}
git pull --ff-only -q
if docker compose build --pull && docker compose up -d && healthy; then
  docker image prune -f >/dev/null
  echo "PlanMark actualizado a la $(sed -n "s/^const CACHE = '[a-z-]*\(v[0-9]*\)'.*/\1/p" ../sw.js)."
  exit 0
fi
echo 'La versión nueva no arranca: se vuelve a la anterior.' >&2
docker compose logs --tail 25 app >&2 || true
git checkout -q -B "$(git branch --show-current)" "$before"
docker compose up -d --build
healthy && echo 'La versión anterior está funcionando.' >&2
exit 1
