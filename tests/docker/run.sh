#!/usr/bin/env bash
# Runs the tests in a container; replay reaches only WireMock.
# Usage: tests/docker/run.sh <network> [vitest args...]
# network: replay (answers from each test's fixture), live (real network).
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
export HOST_UID=$(id -u) HOST_GID=$(id -g)
export WORKTREE=$PWD
# Compose defaults the project name to "docker" everywhere, so worktrees would tear down each other's containers.
name=$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9_-' '-' | sed 's/^[^a-z0-9]*//;s/-*$//')
export COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-${name:-tests}}
export REPOSITORY=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
compose="docker compose -f tests/docker/compose.yaml"
# tf's compile cache and jiti's transform cache outlive the container, so a run's first tf launches start warm (#274).
# Made here, as the host user: a directory Docker makes for a bind mount belongs to root.
export TEST_CACHE=${TEST_CACHE:-$PWD/.cache/tests}
mkdir -p "$TEST_CACHE/xdg" "$TEST_CACHE/jiti"
# The container has just from apt, so the runner needs none.
# CI builds the image once, from a layer cache, and names it in TF_TEST_IMAGE.
# Locally the tag hashes the image inputs, shared by every worktree, and builds only when missing:
# a rebuild with every layer cached still cost 40s to minutes per run (#1705).
if [ -z "${TF_TEST_IMAGE:-}" ]; then
  export TF_TEST_IMAGE=tf-tests:$(sha256sum tests/docker/Dockerfile tests/docker/test-ca.crt | sha256sum | cut -c1-12)
  docker image inspect "$TF_TEST_IMAGE" >/dev/null 2>&1 || docker build -t "$TF_TEST_IMAGE" tests/docker
fi
# Removing a container takes this daemon about 25s, so wiremock stays up between runs and the tests' container is
# removed in the background.
if [ "$NETWORK" = replay ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$COMPOSE_PROJECT_NAME-wiremock-1" 2>/dev/null)" != healthy ]; then
  $compose up -d --wait --wait-timeout 60 wiremock
fi
run=$COMPOSE_PROJECT_NAME-tests-$$
trap '(docker rm -f "$run" >/dev/null 2>&1 &)' EXIT
$compose run --name "$run" tests just _test-host "$@"
