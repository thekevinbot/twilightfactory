/** Event Streams: the sync follows each open pull request through `gh event listen`, and an event makes it read that pull request now. */
import { afterEach, describe, expect, test } from 'vitest';
import { fakeGh } from './gh-cli.ts';
import { github, pullNode, until } from './github.ts';

let gh: Awaited<ReturnType<typeof github>>;
afterEach(() => gh?.stop());

const TYPES = [
  'com.github.pull_request.state.changed.v1',
  'com.github.pull_request.head.changed.v1',
  'com.github.pull_request.merge_conflict.v1',
  'com.github.pull_request.check_suite.status.changed.v1',
  'com.github.pull_request.review.submitted.v1',
];

const following = async (cli: Awaited<ReturnType<typeof fakeGh>>, number: number) => {
  await until(async () => (await cli.calls()).some(call => call.startsWith(`event listen --subscription sub-${number}`)));
};

/** Polls catch everything in the end; a stream makes a pull request's change show in well under a poll. */
describe('events', () => {
  /** Each open pull request gets one subscription for every event type tf cares about. */
  test('It subscribes to each open pull request', async () => {
    gh = await github();
    const cli = await fakeGh();
    await gh.openPulls([{ number: 7, headRefOid: 'h7', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }]);
    await gh.start({ gh: cli.bin }).cycle();
    await following(cli, 7);
    expect((await cli.calls())[0]).toBe(
      `event subscription create --resource https://github.com/acme/widgets/pull/7 --event ${TYPES.join(',')} --json id,expiresAt`,
    );
  });

  /** Every event type reads the pull request again, well before the next poll. */
  test.each(TYPES)('It reads the pull request again on %s', async type => {
    gh = await github();
    const cli = await fakeGh();
    await gh.openPulls([{ number: 7, headRefOid: 'h7', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }]);
    await gh.item(7, pullNode(7));
    await gh.start({ gh: cli.bin }).cycle();
    await following(cli, 7);
    await gh.item(7, pullNode(7, { title: 'Renamed' }));
    await cli.emit(7, type);
    await until(async () => (await gh.file('pull-requests/7.json'))?.title === 'Renamed');
    expect((await gh.file('pull-requests/7.json'))?.title).toBe('Renamed');
  });

  /** A conflict or a new head changes mergeability, so the open pull requests' merge states are read too. */
  test('It reads merge states again on a merge conflict', async () => {
    gh = await github();
    const cli = await fakeGh();
    await gh.openPulls([{ number: 7, headRefOid: 'h7', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }]);
    await gh.item(7, pullNode(7));
    await gh.start({ gh: cli.bin }).cycle();
    await following(cli, 7);
    await gh.openPulls([{ number: 7, headRefOid: 'h7', mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }]);
    await cli.emit(7, 'com.github.pull_request.merge_conflict.v1');
    await until(async () => JSON.stringify(await gh.file('merge-states.json')).includes('conflicting'));
    expect((await gh.file<{ pullRequests: { mergeable: string }[] }>('merge-states.json'))?.pullRequests[0]?.mergeable).toBe('conflicting');
  });

  /** A pull request that closed stops being followed, and its subscription is deleted. */
  test('It stops following a pull request once it closes', async () => {
    gh = await github();
    const cli = await fakeGh();
    await gh.openPulls([{ number: 7, headRefOid: 'h7', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }]);
    const sync = gh.start({ gh: cli.bin });
    await sync.cycle();
    await following(cli, 7);
    await gh.openPulls([]);
    await gh.mainAt('main2');
    await sync.cycle();
    await until(async () => (await cli.calls()).includes('event subscription delete sub-7'));
    expect(await cli.calls()).toContain('event subscription delete sub-7');
  });

  /** Without the gh CLI the sync still works, by polling alone. */
  test('It polls alone without the gh CLI', async () => {
    gh = await github();
    await gh.openPulls([{ number: 7, headRefOid: 'h7', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }]);
    await gh.start().cycle();
    expect((await gh.file<{ pullRequests: unknown[] }>('merge-states.json'))?.pullRequests).toHaveLength(1);
  });
});
