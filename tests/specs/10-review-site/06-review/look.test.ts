/**
 * How a review card looks: its comment reads as prose, and its level shows at a glance. Kevin's cards were a block of
 * bold monospace once (#2587), with a bare number for the level (#2588).
 */
import { describe, expect, test } from 'vitest';
import { reviewSite } from '../../../utils/mod-tab.ts';
import { cardOf, landFlags, openedReview } from '../../../utils/review-tab.ts';

const PROSE = 'A long comment that Kevin reads as prose. '.repeat(8);
const MEANINGS = [
  'changes a state machine or stored state',
  'could break tf or lose work',
  'a guess made without Kevin',
  'a workaround, a shortcut or a known gap',
  'minor, for the record',
];

const site = reviewSite(
  {},
  {
    prepare: cwd =>
      landFlags(cwd, {
        urgent: { level: 0, comment: 'Look first.' },
        prose: { level: 1, comment: PROSE },
        plain: { level: 2, comment: 'A guess.' },
        file: { level: 3, comment: 'A shortcut.' },
        read: { level: 4, comment: 'Seen.', reviewed: true },
      }),
  },
);

/** Kevin reads the comment, so it is set as prose, not as code. */
describe("A card's look", () => {
  /** It is long enough to wrap. */
  describe('Of a comment in prose', () => {
    const page = openedReview(() => site().url, 'prose');

    /** One was a bold monospace block about 105 characters wide (#2587). */
    test('The comment is proportional, of normal weight, and about 70 characters wide', async () => {
      const look = await cardOf(page())
        .locator('.body')
        .evaluate(body => {
          const width = (text: string) => {
            const span = document.createElement('span');
            span.textContent = text;
            body.append(span);
            const drawn = span.getBoundingClientRect().width;
            span.remove();
            return drawn;
          };
          return {
            weight: getComputedStyle(body).fontWeight,
            thin: width('i'.repeat(20)),
            wide: width('W'.repeat(20)),
            characters:
              body.getBoundingClientRect().width / (width('0'.repeat(20)) / 20),
          };
        });
      expect(look.weight).toBe('400');
      expect(look.thin).toBeLessThan(look.wide * 0.7);
      expect(look.characters).toBeGreaterThanOrEqual(60);
      expect(look.characters).toBeLessThanOrEqual(80);
    });
  });

  /** The one read already is a click away. */
  describe('Of the most urgent flag', () => {
    const page = openedReview(() => site().url, 'urgent');

    /** A level 0 flag has to stand out, and one Kevin has read fades back without going away (#1473). */
    test('Level 0 is lit in a color of its own, and a flag already read is dimmed and says who read it', async () => {
      const style = () =>
        cardOf(page()).evaluate(each => {
          const { borderColor, opacity } = getComputedStyle(each);
          return { borderColor, opacity: Number(opacity) };
        });
      const urgent = await style();
      await page().goto(`${site().url}#read`);
      await cardOf(page())
        .getByText('reviewed by Kevin on 2026-12-01')
        .waitFor();
      // It fades over a moment.
      await expect.poll(async () => (await style()).opacity).toBeLessThan(0.5);
      const read = await style();
      expect(urgent.borderColor).not.toBe(read.borderColor);
      expect(urgent.opacity).toBe(1);
      expect(
        await page().getByRole('button', { name: 'Mark reviewed' }).count(),
      ).toBe(0);
    });
  });

  /** The folded details spell out each level, as a bare number meant nothing to Kevin (#2588). */
  describe.each([
    ['urgent', 0],
    ['prose', 1],
    ['plain', 2],
    ['file', 3],
    ['read', 4],
  ] as const)('The %s flag', (hash, level) => {
    const page = openedReview(() => site().url, hash);

    /** The number comes with its meaning. */
    test(`Says what level ${level} means`, async () => {
      await cardOf(page()).getByText('Level, filed and commit').click();
      await cardOf(page()).getByText(`L${level}: ${MEANINGS[level]}`).waitFor();
    });
  });
});
