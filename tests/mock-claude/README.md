# A mock of Claude Code

The specs run tf's mod in this instead of Claude Code, so they wait on tf and little else. It starts in about 50 ms, and a new one starts for every test.

It has only what tf's mod uses: the hooks a mod registers, the nouns on `$`, the pane and the chat around it, the keyboard, questions, toasts, and agents that call the mocked model. It draws with Ink, as Claude Code does, and speaks to the terminal the specs read.

`just test` uses it. `just test-real` runs the same specs in Claude Code itself, in a container of its own:

```sh
just test tests/specs/08-pane
just test-real tests/specs/08-pane
```

A spec that passes in one and fails in the other means the mock is wrong, and Claude Code is right. Fix the mock; don't change the spec to suit it.

`build.ts` bundles it into one file before the specs start. `main.ts` is where it begins, `engine.ts` is what a mod gets as `$`, and `paint.ts` puts the screen together. When a file in the mod's `hooks` folder changes, it bundles the mod again and loads that, as Claude Code does.
