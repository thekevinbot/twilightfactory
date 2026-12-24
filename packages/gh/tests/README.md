# gh tests

These specs cover how `twilight-gh` ([README](../README.md)) calls GitHub: its rate-limit pacing, retries, stalled requests, the app's token, and the writes tf makes. They are unit specs for agents' own use and never run in CI (#2361). The sync's specs are in `../specs`.

The specs never reach GitHub. Each hands its client a fake `fetch` that answers like GitHub and records each request.
