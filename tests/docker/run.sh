#!/usr/bin/env bash
# Runs the tests in a container; replay reaches only WireMock.
# Usage: tests/docker/run.sh <network> [vitest args...]
# network: replay (answers from each test's fixture), live (real network).
# REAL_CLAUDE=1 runs them on Claude Code itself, in containers of their own, and otherwise they run on its mock.
set -euo pipefail
export NETWORK=$1
shift
case "$NETWORK" in
  replay) export EGRESS=nowhere ;;
  live) export EGRESS=internet ;;
  record)
    printf '%s\n' 'WireMock record mode is not implemented yet; use NETWORK=live or replay.' >&2
    exit 1
    ;;
  *)
    printf '%s\n' "Unknown NETWORK mode: $NETWORK" >&2
    exit 1
    ;;
esac
target=$([ "${REAL_CLAUDE:-}" = 1 ] && echo real || echo mock)
export HOST_UID=$(id -u) HOST_GID=$(id -g)
export WORKTREE=$PWD
# Compose defaults the project name to "docker" everywhere, so worktrees would tear down each other's containers.
name=$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9_-' '-' | sed 's/^[^a-z0-9]*//;s/-*$//')
export COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-${name:-tests}}
[ "$target" = mock ] || COMPOSE_PROJECT_NAME+=-$target
export REPOSITORY=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
compose="docker compose -f tests/docker/compose.yaml"
# tf's compile cache outlives the container, so a run's first tf launches start warm (#274).
# Made here, as the host user: a directory Docker makes for a bind mount belongs to root.
export TEST_CACHE=${TEST_CACHE:-$PWD/.cache/tests}
mkdir -p "$TEST_CACHE/xdg"
# The container has just from apt, so the runner needs none.
# CI builds the image once, from a layer cache, and names it in TF_TEST_IMAGE.
# Locally the tag hashes the image inputs, shared by every worktree, and builds only when missing:
# a rebuild with every layer cached still cost 40s to minutes per run (#1705).
if [ -z "${TF_TEST_IMAGE:-}" ]; then
  export TF_TEST_IMAGE=tf-tests:$(sha256sum tests/docker/Dockerfile tests/docker/test-ca.crt | sha256sum | cut -c1-12)-$target
  docker image inspect "$TF_TEST_IMAGE" >/dev/null 2>&1 || docker build --target "$target" -t "$TF_TEST_IMAGE" tests/docker
fi
# What the containers were made from: a change to it recreates them.
export TESTS_SETUP=$TF_TEST_IMAGE-$NETWORK-$(sha256sum tests/docker/compose.yaml | cut -c1-12)
# Creating and removing containers is slow on a busy daemon (removal took 25s), so the containers stay up between runs
# and each run is an exec. A new image, network or compose file recreates them.
tests=$COMPOSE_PROJECT_NAME-tests-1
wiremock=$COMPOSE_PROJECT_NAME-wiremock-1
if [ "$(docker inspect -f '{{.State.Running}} {{index .Config.Labels "tf.tests"}}' "$tests" 2>/dev/null)" != "true $TESTS_SETUP" ] ||
  { [ "$NETWORK" = replay ] && [ "$(docker inspect -f '{{.State.Running}}' "$wiremock" 2>/dev/null)" != true ]; }; then
  $compose up -d --wait --wait-timeout 60 tests $([ "$NETWORK" = replay ] && echo wiremock)
fi
# WireMock outlives the run too, and a killed run leaves its stubs and journal behind: every request then matches
# against thousands of stale stubs.
[ "$NETWORK" = replay ] && docker exec "$wiremock" wget -qO- --post-data= http://localhost:8080/__admin/reset >/dev/null
# A killed exec leaves its process running in the container, so the run gets its own session to kill on exit.
sid=/tmp/run-$$.sid
# The specs' temporary folders go with the run: the container stays up, and 300,000 of them had piled up in its /tmp.
# The name is short because the specs' sockets live there, and a socket's path has a limit.
scratch=/run/r$$
trap 'docker exec "$tests" sh -c "kill -- -\$(cat $sid); rm -f $sid" >/dev/null 2>&1; docker exec -d "$tests" rm -rf "$scratch" >/dev/null 2>&1' EXIT
trap 'exit 143' INT TERM HUP
docker exec $([ -t 1 ] && echo -t) -e SUITE="${SUITE:-}" -e REAL_CLAUDE="${REAL_CLAUDE:-}" -e TEST_RECIPE="${TEST_RECIPE:-_test-host}" -e RETRY="${RETRY:-0}" -e TMPDIR="$scratch" -w "$WORKTREE" "$tests" \
  setsid -w sh -c 'echo $$ > "$0"; mkdir -p "$TMPDIR"; exec just "$TEST_RECIPE" "$@"' "$sid" "$@"
