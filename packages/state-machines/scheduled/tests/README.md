# scheduled tests

These specs cover the [scheduled machine](../README.md), which starts an agent defined in `agents/<name>/` on its cron.

They are pure unit specs. A table holds one case per branch of the machine's README, with a fixed clock, so no spec waits on a real cron. Others check that a cron is read in UTC. They are for agents' own use and never run in CI (#2361).
