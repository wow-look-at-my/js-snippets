// Tests for the cubic Bezier module.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cubicThrough, evalCubic, sampleCubic, type CubicBezier } from './bezier.ts';
import { distance } from './vecn.ts';

const curve: CubicBezier = [[0, 0], [1, 3], [4, -2], [6, 1]];

test('evalCubic starts and ends on the end points', () => {
  assert.deepEqual(evalCubic(curve, 0), [0, 0]);
  assert.deepEqual(evalCubic(curve, 1), [6, 1]);
});

test('evalCubic at the middle is the de Casteljau midpoint', () => {
  const x = (0 + 3 * 1 + 3 * 4 + 6) / 8;
  const y = (0 + 3 * 3 + 3 * -2 + 1) / 8;
  assert.ok(distance(evalCubic(curve, 0.5), [x, y]) < 1e-12);
});

test('cubicThrough passes through its four points at thirds', () => {
  const through = cubicThrough(curve);
  curve.forEach((p, i) => assert.ok(distance(evalCubic(through, i / 3), p) < 1e-12));
});

test('cubicThrough of evenly spaced collinear points is the straight segment', () => {
  const through = cubicThrough([[0, 0], [1, 2], [2, 4], [3, 6]]);
  for (const [x, y] of sampleCubic(through, 11)) assert.ok(Math.abs(y - 2 * x) < 1e-12);
});

test('sampleCubic includes both ends and rejects a bad count', () => {
  const points = sampleCubic(curve, 5);
  assert.equal(points.length, 5);
  assert.deepEqual(points[0], [0, 0]);
  assert.deepEqual(points[4], [6, 1]);
  assert.throws(() => sampleCubic(curve, 1), RangeError);
  assert.throws(() => sampleCubic(curve, 2.5), RangeError);
});
