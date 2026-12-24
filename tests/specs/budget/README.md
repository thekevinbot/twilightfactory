# Budgets

How fast tf answers and how little it costs. Kevin wants most of tf to answer "in under .1s" (#3660), and it runs all
day beside the agents on one machine.

These run apart from the other specs, with `SUITE=budget just test`, one file at a time, so another spec's load doesn't
move the numbers (#268, #2453). The measuring happens in setup hooks. Each test then checks one number against its limit.

- `commands.test.ts`: each `tf` command answers in under 0.1 s.
- `loop-start.test.ts`: how soon a loop answers after it starts.
- `idle-loop.test.ts`: the processes, memory, GitHub calls and stalls of a loop with nothing to do.
- `site-routes.test.ts`: each `/api` route of the review site answers in under 0.1 s.
- `busy-trains.test.ts`: the trains tab's view answers in under 0.1 s with twelve trains open and eighteen pull requests waiting.
- `site-paint.test.ts`: each tab of the review site draws within half a second, after a busy month and beside a long chat.
- `site-load.test.ts`: a new server's first page load, and how soon the files tab shows VS Code's folder tree.
- `pane-keys.test.ts`: each key pressed in the pane changes the screen in under 0.1 s.
