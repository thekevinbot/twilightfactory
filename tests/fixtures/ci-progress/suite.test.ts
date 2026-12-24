import { describe, expect, test } from 'vitest';

let tries = 0;

describe('A suite', () => {
  test('passes', () => {
    expect(1).toBe(1);
  });
  test('fails', () => {
    throw new Error('the server is down');
  });
  test('passes on its second try', () => {
    tries += 1;
    if (tries === 1) {
      throw new Error('too slow');
    }
  });
});
