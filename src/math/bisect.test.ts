// Tests for bisection root finding.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bisect } from './bisect.ts';

test('bisect finds the root of a rising and of a falling function', () => {
  assert.ok(Math.abs(bisect((x) => x * x - 2, 0, 2) - Math.SQRT2) < 1e-15);
  assert.ok(Math.abs(bisect(Math.cos, 0, 3) - Math.PI / 2) < 1e-15);
});

test('bisect returns an end that is already a root', () => {
  assert.equal(bisect((x) => x, 0, 1), 0);
  assert.equal(bisect((x) => x - 1, 0, 1), 1);
});

test('bisect rejects an interval without a sign change', () => {
  assert.throws(() => bisect((x) => x * x + 1, -1, 1), RangeError);
  assert.throws(() => bisect(() => NaN, 0, 1), RangeError);
});
