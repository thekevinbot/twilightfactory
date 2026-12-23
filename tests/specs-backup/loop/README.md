# loop

Specs that keep tf's loop running: it rebuilds and restarts itself after a merge, runs under systemd, pulls main, and answers its socket and web address. If one of these fails, tf stops or acts twice.

Most run the built CLI (`packages/twilight-factory/dist/cli.js`) in a pseudo-terminal through curtaincall, or as a child process, against a throwaway git repo from `gitRepo()`. GitHub is never reached: WireMock in the test Docker network answers requests from fixture folders under `tests/fixtures/`, isolated by each test's token. Specs import `wiremockRequests` and `requestLog` from `tests/utils/wiremock.ts`, and `startTf`, `startLoop` and `cli` from `tests/utils/tf.ts`. `tf-mod-*` specs start Claude Code with the mod, as [mod-pane](../mod-pane/README.md) describes.
