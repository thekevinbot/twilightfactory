# ci

Specs that keep the suite's verdict fast and trustworthy, since a train lands only on it. If one of these fails, other specs' results can't be trusted.

- CI: tests.yml, train-tests.yml, the shared setup-tests action and the scripts under .github/scripts they call. Most parse the workflow YAML and check its structure, since a real run can only happen on GitHub.
- Picking specs: `budget`, `named-budget`, `repeat`, `select` and `shards` hold pure units for .github/scripts/pr-tests.mjs, which picks the specs a branch's diff touches for pr-tests.yml and plans the jobs for `tf test`.
- Timing and flakes: pure units for .github/scripts/median.mjs, the median test time against Kevin's 1s target.
