// Tests for the nonlinear least-squares solver.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fitNonlinear } from './nonlinear-least-squares.ts';
import { distance } from './vecn.ts';

test('fitNonlinear recovers an exponential decay', () => {
  const ts = Array.from({ length: 20 }, (_, i) => i / 5);
  const ys = ts.map((t) => 3 * Math.exp(-0.7 * t) + 0.5);
  const fit = fitNonlinear(([a, b, c]) => ts.map((t, i) => a * Math.exp(-b * t) + c - ys[i]), [1, 1, 0]);
  assert.ok(distance(fit.x, [3, 0.7, 0.5]) < 1e-6);
  assert.ok(fit.rms < 1e-7);
});

test('fitNonlinear walks the Rosenbrock valley', () => {
  const fit = fitNonlinear(([x, y]) => [10 * (y - x * x), 1 - x], [-1.2, 1], { maxSteps: 200 });
  assert.ok(distance(fit.x, [1, 1]) < 1e-4);
});

test('fitNonlinear leaves an exact start alone', () => {
  const fit = fitNonlinear(([x]) => [x - 2], [2]);
  assert.deepEqual(fit, { x: [2], residuals: [0], rms: 0, steps: 0 });
});

test('fitNonlinear is never worse than the start, even when a parameter does nothing', () => {
  const fit = fitNonlinear(([x]) => [x - 2, x - 4], [0, 7]);
  assert.ok(fit.rms <= Math.sqrt(10));
  assert.equal(fit.x[1], 7);
});

test('fitNonlinear does not change the start and rejects a start that is not finite', () => {
  const start = [0];
  fitNonlinear(([x]) => [x - 2], start);
  assert.deepEqual(start, [0]);
  assert.throws(() => fitNonlinear(() => [NaN], [0]), RangeError);
});
