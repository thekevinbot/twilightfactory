set shell := ["bash", "-cu"]

default:
    @just --list

install:
    pnpm install
    node_modules/.bin/lefthook install --reset-hooks-path --force
    bash .lefthook/install-pre-push.sh

lint:
    pnpm run lint

typecheck:
    pnpm run typecheck

# Refresh the mod's checked-in types from the ones Claude Code writes when it loads the mod (#853).
mod-types:
    cp packages/twilight-factory/mod/.claude-plugin/types/claude-code/index.d.ts packages/twilight-factory/mod-types/claude-code/index.d.ts

build:
    pnpm run build

# Tests always run in the container; this is the run inside it.
[positional-arguments]
_test-host *args: build
    PATH="$PWD/node_modules/.bin:$PATH" vitest run --config tests/vitest.config.ts --root . "$@"

[positional-arguments]
_test-gh-host *args:
    PATH="$PWD/node_modules/.bin:$PATH" vitest run --config packages/gh/specs/vitest.config.ts --root . "$@"

# The gh package's sync, against WireMock.
[positional-arguments]
test-gh *args:
    TEST_RECIPE=_test-gh-host tests/docker/run.sh replay "$@"

[positional-arguments]
test *args:
    just test-docker replay "$@"

# The same on Claude Code itself rather than its mock, in a container of its own.
[positional-arguments]
test-real *args:
    REAL_CLAUDE=1 just test "$@"

# Run the tests in a container; see tests/docker/run.sh for the network modes.
[positional-arguments]
test-docker network="replay" *args:
    shift; tests/docker/run.sh {{network}} "$@"
